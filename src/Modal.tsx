import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
let modalCount=0;
let originalOverflow='';
export function Modal({title,children,onClose,wide=false,dismissible=true}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean;dismissible?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  const close=useRef(onClose);close.current=onClose;
  useEffect(()=>{
    const old=document.activeElement as HTMLElement;const box=ref.current;
    const focus=()=>(box?.querySelector<HTMLElement>('input,button,select,textarea,[tabindex="0"]')??box)?.focus();focus();
    function keyboard(e:KeyboardEvent){
      const dialogs=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if(dialogs[dialogs.length-1]!==box)return;
      if(e.key==='Escape'){e.preventDefault();if(dismissible)close.current();}
      if(e.key==='Tab'){
        const list=box?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]');if(!list?.length){e.preventDefault();box?.focus();return;}
        const first=list[0],last=list[list.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    }
    if(modalCount++===0){originalOverflow=document.body.style.overflow;document.body.style.overflow='hidden';}
    document.addEventListener('keydown',keyboard);
    return()=>{if(--modalCount===0)document.body.style.overflow=originalOverflow;document.removeEventListener('keydown',keyboard);old?.focus();};
  },[dismissible]);
  return <div className="modal-backdrop"><div ref={ref} tabIndex={-1} className={`modal ${wide?'wide':''}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><h2>{title}</h2>{dismissible&&<button className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={22}/></button>}</div><div className="modal-content">{children}</div></div></div>;
}
