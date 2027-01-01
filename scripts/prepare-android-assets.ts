import { rm } from 'node:fs/promises';
import { resolve,relative,dirname,isAbsolute } from 'node:path';

// Vite copies public downloads for the website. APKs must not contain previous
// APKs or the hosted update manifest: the updater always requests it remotely.
const root=resolve(process.cwd()),dist=resolve(root,'dist');
for(const leaf of ['descargas','updates']) {
  const target=resolve(dist,leaf),inside=relative(root,target);
  if(dirname(target)!==dist||inside.startsWith('..')||isAbsolute(inside))throw new Error('Ruta de archivos Android fuera del proyecto.');
  await rm(target,{recursive:true,force:true});
}
console.log('Archivos Android preparados sin incluir APKs anteriores.');
