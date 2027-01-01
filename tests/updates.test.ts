import { describe,it,expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { androidRelease } from '../scripts/publish-android';
import { emptyUpdate,megabytes,updatePercent } from '../src/updates';

describe('Actualizaciones Android',()=>{
  it('calcula MB decimales y porcentaje sin exceder el rango de la barra',()=>{
    expect(megabytes(1_250_000)).toBe('1,25 MB');expect(megabytes(0)).toBe('0,00 MB');
    expect(updatePercent({...emptyUpdate,downloadedBytes:1_250_000,totalBytes:2_500_000})).toBe(50);
    expect(updatePercent({...emptyUpdate,downloadedBytes:20,totalBytes:10})).toBe(100);
    expect(updatePercent(emptyUpdate)).toBe(0);
  });
  it('publica la identidad, URL fija, tamaño real y hash de los bytes de la APK',()=>{
    const release=androidRelease('1.0.3',4,Buffer.from('abc'));
    expect(release).toEqual({applicationId:'ar.rifa.pruebas',version:'1.0.3',versionCode:4,url:'https://rifa-celulares-theta.vercel.app/descargas/rifa-1.0.3.apk',size:3,sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'});
    expect(()=>androidRelease('../bad',4,Buffer.from('abc'))).toThrow();
    expect(()=>androidRelease('1.0.3',0,Buffer.from('abc'))).toThrow();
    expect(()=>androidRelease('1.0.3',4,Buffer.alloc(0))).toThrow();
  });
  it('el servidor de actualizaciones coincide con el origen admitido por Android',async()=>{
    const source=await readFile('android/app/src/main/java/ar/rifa/pruebas/AppUpdaterPlugin.java','utf8');
    expect(androidRelease('1.0.3',4,Buffer.from('abc')).url).toContain(/ORIGIN = "([^"]+)"/.exec(source)![1]);
  });
});
