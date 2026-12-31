import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
export function Modal({title,children,onClose,wide=false}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  const close=useRef(onClose);close.current=onClose;
  useEffect(()=>{
    const old=document.activeElement as HTMLElement;const box=ref.current;
    const focus=()=>box?.querySelector<HTMLElement>('input,button,select,textarea,[tabindex="0"]')?.focus();focus();
    function keyboard(e:KeyboardEvent){
      if(e.key==='Escape'){e.preventDefault();close.current();}
      if(e.key==='Tab'){
        const list=box?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex="0"]');if(!list?.length)return;
        const first=list[0],last=list[list.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    }
    const overflow=document.body.style.overflow;document.body.style.overflow='hidden';document.addEventListener('keydown',keyboard);
    return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',keyboard);old?.focus();};
  },[]);
  return <div className="modal-backdrop"><div ref={ref} className={`modal ${wide?'wide':''}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={22}/></button></div>{children}</div></div>;
}
