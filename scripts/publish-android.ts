import { createHash } from 'node:crypto';
import { copyFile,mkdir,readFile,writeFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function androidRelease(version:string,versionCode:number,apk:Buffer) {
  if(!/^\d+\.\d+\.\d+$/.test(version)||!Number.isSafeInteger(versionCode)||versionCode<1||versionCode>2147483647||!apk.length||apk.length>100_000_000)throw new Error('La versión o la APK no son válidas.');
  return {applicationId:'ar.rifa.pruebas',version,versionCode,url:`https://rifa-celulares-theta.vercel.app/descargas/rifa-${version}.apk`,size:apk.length,sha256:createHash('sha256').update(apk).digest('hex')};
}
export async function publishAndroid(root=process.cwd()) {
  const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
  const gradle=await readFile(join(root,'android/app/build.gradle'),'utf8');
  const code=Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);
  if(/versionName\s+"([^"]+)"/.exec(gradle)?.[1]!==version)throw new Error('La versión Android debe coincidir con package.json.');
  const path=join(root,`artifacts/rifa-${version}.apk`);
  const apk=await readFile(path);const manifest=androidRelease(version,code,apk);
  await mkdir(join(root,'public/updates'),{recursive:true});await mkdir(join(root,'public/descargas'),{recursive:true});
  await copyFile(path,join(root,`public/descargas/rifa-${version}.apk`));
  await writeFile(join(root,'public/updates/android.json'),JSON.stringify(manifest,null,2)+'\n');
  await writeFile(`${path}.sha256`,`${manifest.sha256}  rifa-${version}.apk\n`);
  console.log(`APK ${version} y manifiesto de actualización preparados (${manifest.size} bytes).`);
  return manifest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await publishAndroid();
