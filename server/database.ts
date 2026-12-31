import { neon } from '@neondatabase/serverless';

type Row = Record<string, any>;
export type Result<T = any> = { data: T; error: { message: string } | null };
type Execute = (text: string, values?: any[]) => Promise<Row[]>;
const tables = new Set(['profiles','settings','raffles','tickets','reservations','payment_attempts','receipts','receipt_emails','incidents','app_signal']);
const identifier = (value: string) => { if (!/^[a-z_][a-z_0-9]*$/.test(value)) throw new Error('Invalid SQL identifier'); return `"${value}"`; };
const functions: Record<string, [string, string][]> = {
  rifa_command: [['p_actor','uuid'],['p_action','text'],['p_data','jsonb']],
  rifa_apply_payment: [['p_attempt','uuid'],['p_payment_id','text'],['p_status','text'],['p_amount_cents','bigint'],['p_currency','text'],['p_collector_id','text'],['p_live_mode','boolean']],
  rifa_expire: [], rifa_signal: [], rifa_claim_emails: [], rifa_summary: [['p_raffle','uuid']], rifa_login_gate: [['p_key','text']],
};

// Internal, parameterized PostgreSQL queries. This module is never imported by
// the APK. There is no public database key or client-side database access.
class Query implements PromiseLike<Result> {
  private fields='*'; private values:any[]=[]; private filters:string[]=[]; private ordering=''; private count='';
  private operation:'select'|'update'|'upsert'='select'; private payload:Row={}; private conflict=''; private returning=false;
  private cardinality:'many'|'one'|'optional'='many';
  constructor(private execute:Execute, private table:string) { if(!tables.has(table))throw new Error('Invalid table'); }
  private bind(value:unknown){this.values.push(value);return `$${this.values.length}`;}
  select(columns='*'){this.fields=columns==='*'?'*':columns.split(',').map(identifier).join(',');if(this.operation!=='select')this.returning=true;return this;}
  eq(column:string,value:unknown){this.filters.push(`${identifier(column)}=${this.bind(value)}`);return this;}
  lt(column:string,value:unknown){this.filters.push(`${identifier(column)}<${this.bind(value)}`);return this;}
  is(column:string,value:null){if(value!==null)throw new Error('Invalid null filter');this.filters.push(`${identifier(column)} is null`);return this;}
  in(column:string,values:unknown[]){this.filters.push(values.length?`${identifier(column)} in (${values.map(v=>this.bind(v)).join(',')})`:'false');return this;}
  or(expression:string){
    // Only the checkout lease condition is supported. Never interpolate an
    // arbitrary filter expression into SQL.
    const match=/^creation_claimed_at\.is\.null,creation_claimed_at\.lt\.(.+)$/.exec(expression);
    if(!match||!Number.isFinite(Date.parse(match[1])))throw new Error('Invalid lease filter');
    this.filters.push(`(creation_claimed_at is null or creation_claimed_at<${this.bind(match[1])}::timestamptz)`);return this;
  }
  order(column:string,options?:{ascending?:boolean}){this.ordering=` order by ${identifier(column)} ${options?.ascending===false?'desc':'asc'}`;return this;}
  limit(value:number){if(!Number.isInteger(value)||value<1||value>1000)throw new Error('Invalid limit');this.count=` limit ${value}`;return this;}
  single(){this.cardinality='one';return this;}
  maybeSingle(){this.cardinality='optional';return this;}
  update(payload:Row){this.operation='update';this.payload=payload;return this;}
  upsert(payload:Row,options:{onConflict:string}){this.operation='upsert';this.payload=payload;this.conflict=identifier(options.onConflict);return this;}
  private async run():Promise<Result>{
    try{
      const table=`public.${identifier(this.table)}`;let sql:string;
      const where=this.filters.length?` where ${this.filters.join(' and ')}`:'';
      if(this.operation==='select')sql=`select ${this.fields} from ${table}${where}${this.ordering}${this.count}`;
      else if(this.operation==='update')sql=`update ${table} set ${Object.entries(this.payload).map(([k,v])=>`${identifier(k)}=${this.bind(v)}`).join(',')}${where}${this.returning?` returning ${this.fields}`:''}`;
      else{
        const keys=Object.keys(this.payload);sql=`insert into ${table} (${keys.map(identifier).join(',')}) values (${keys.map(k=>this.bind(this.payload[k])).join(',')}) on conflict (${this.conflict}) do update set ${keys.map(k=>`${identifier(k)}=excluded.${identifier(k)}`).join(',')}${this.returning?` returning ${this.fields}`:''}`;
      }
      const rows=await this.execute(sql,this.values);
      if(this.cardinality==='one'&&rows.length!==1)throw new Error('CONFLICT:El registro cambió. Actualizá e intentá nuevamente.');
      if(this.cardinality==='optional'&&rows.length>1)throw new Error('Ambiguous result');
      return {data:this.cardinality==='many'?rows:rows[0]??null,error:null};
    }catch(error){return {data:null,error:{message:error instanceof Error?error.message:'Database error'}};}
  }
  then<TResult1=Result,TResult2=never>(fulfilled?:((value:Result)=>TResult1|PromiseLike<TResult1>)|null,rejected?:((reason:any)=>TResult2|PromiseLike<TResult2>)|null):Promise<TResult1|TResult2>{return this.run().then(fulfilled,rejected);}
}
export class Database {
  constructor(public readonly execute:Execute){}
  from(table:string){return new Query(this.execute,table);}
  async rpc(name:string,params:Row={}):Promise<Result>{
    try{
      const spec=functions[name];if(!spec)throw new Error('Invalid function');
      const args=spec.map(([key,type],i)=>`$${i+1}::${type}`).join(',');
      const values=spec.map(([key,type])=>type==='jsonb'?JSON.stringify(params[key]):params[key]);
      const set=name==='rifa_claim_emails';
      const rows=await this.execute(set?`select * from public.${identifier(name)}(${args})`:`select public.${identifier(name)}(${args}) as result`,values);
      return {data:set?rows:rows[0]?.result,error:null};
    }catch(error){return {data:null,error:{message:error instanceof Error?error.message:'Database error'}};}
  }
}
let cached:Database|undefined;
export function database(){
  if(!cached){
    const url=process.env.DATABASE_URL;if(!url)throw new Error('CONFIG:Falta conectar Neon.');
    const sql=neon(url);cached=new Database((text,values=[])=>sql.query(text,values) as Promise<Row[]>);
  }
  return cached;
}
