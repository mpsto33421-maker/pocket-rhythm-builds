'use strict';

// Capacitor iOS returns a plain URLResponse for bundled MP3/WAV files.
// An open-ended range selects its 206 response path and still reads the full file.
async function loadGameAudio(ctx,path,signal){
  const bundled=globalThis.location?.protocol==='capacitor:'&&/^audio\//.test(path);
  const file=bundled?path.split('?')[0]:path;
  const name=file.split('/').pop().split('?')[0];
  async function read(range){
    const options={signal};
    if(range)options.headers={Range:'bytes=0-'};
    const response=await fetch(file,options);
    if(!response.ok&&!(bundled&&response.status===0))throw Error('HTTP '+response.status);
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength===0)throw Error('EMPTY');
    if(response.status===206){
      const header=response.headers.get('Content-Range');
      if(header&&header!=='bytes 0-'+(bytes.byteLength-1)+'/'+bytes.byteLength)throw Error('PARTIAL');
    }
    return bytes;
  }
  try{
    let bytes;
    try{bytes=await read(bundled)}
    catch(error){
      if(!bundled||signal?.aborted||error.name==='AbortError')throw error;
      bytes=await read(false);
    }
    if(signal?.aborted)throw new DOMException('Aborted','AbortError');
    return await ctx.decodeAudioData(bytes);
  }catch(error){
    if(signal?.aborted||error.name==='AbortError')throw error;
    const reason=/^(HTTP \d+|EMPTY|PARTIAL)$/.test(error.message)?error.message:error.name;
    throw Error('음원을 열 수 없어요 · '+name+' ('+reason+')');
  }
}
