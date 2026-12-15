// Keep one silent player across board updates. The still image stays below it.
export function mountBackground(layer, src) {
 const video = document.createElement('video');
 video.className = 'liquid-film';
 video.muted = video.defaultMuted = video.loop = video.playsInline = true;
 video.disablePictureInPicture = true;
 video.disableRemotePlayback = true;
 video.preload = 'none';
 video.setAttribute('aria-hidden','true');
 const reduced = matchMedia('(prefers-reduced-motion: reduce)');
 const connection = navigator.connection;
 let attempt = 0;
 function playback(){
  const generation = ++attempt;
  const still = reduced.matches || connection?.saveData;
  if(still || document.hidden){
   video.pause();
   if(still) video.classList.remove('playing');
   return;
  }
  if(!video.hasAttribute('src'))video.src=src;
  video.play().catch(()=>{
   if(generation===attempt)video.classList.remove('playing');
  });
 }
 video.onplaying=()=>{
  if(!video.paused)video.classList.add('playing');
 };
 video.onerror=()=>video.classList.remove('playing');
 layer.append(video);
 document.addEventListener('visibilitychange',playback);
 reduced.addEventListener('change',playback);
 connection?.addEventListener?.('change',playback);
 playback();
 return ()=>{
  attempt++;
  document.removeEventListener('visibilitychange',playback);
  reduced.removeEventListener('change',playback);
  connection?.removeEventListener?.('change',playback);
  video.onerror=video.onplaying=null;
  video.pause();video.removeAttribute('src');video.load();video.remove();
 };
}
