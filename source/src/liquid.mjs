// Keep one silent player across board updates. The still image stays below it.
export function mountBackground(layer, src, loadingGrid, profiles) {
 const video = document.createElement('video');
 video.className = 'liquid-film';
 video.muted = video.defaultMuted = video.loop = video.playsInline = true;
 video.disablePictureInPicture = true;
 video.disableRemotePlayback = true;
 video.preload = 'none';
 video.setAttribute('aria-hidden','true');
 const reduced = matchMedia('(prefers-reduced-motion: reduce)');
 const connection = navigator.connection;
 // Choose once so rotation or window resizing cannot restart a playing loop.
 const compact=matchMedia('(max-width: 900px), (pointer: coarse) and (max-height: 600px)').matches;
 const profile=compact?'mobile':'desktop';
 let playbackURL=Array.isArray(profiles)&&profiles.includes(profile)?src+'/'+profile:src;
 let attempt = 0, observer, deadline, frame;
 // Give the first snapshot priority over a large movie. A slow or unavailable
 // controller must not leave the still frame on screen indefinitely.
 function stopWaiting(){
  if(!observer)return;
  observer.disconnect();observer=null;
  clearTimeout(deadline);
  if(frame)cancelAnimationFrame(frame);
 }
 function start(){
  stopWaiting();
  playback();
 }
 function playback(){
  if(observer)return;
  const generation = ++attempt;
  const still = reduced.matches || connection?.saveData;
  if(still || document.hidden){
   video.pause();
   if(still) video.classList.remove('playing');
   return;
  }
  if(!video.hasAttribute('src'))video.src=playbackURL;
  video.play().catch(()=>{
   if(generation===attempt)video.classList.remove('playing');
  });
 }
 video.onplaying=()=>{
  if(!video.paused)video.classList.add('playing');
 };
 video.onerror=()=>{
  video.classList.remove('playing');
  if(playbackURL===src)return;
  playbackURL=src;
  video.removeAttribute('src');
  playback();
 };
 layer.append(video);
 document.addEventListener('visibilitychange',playback);
 reduced.addEventListener('change',playback);
 connection?.addEventListener?.('change',playback);
 if(loadingGrid){
  observer=new MutationObserver(()=>{
   if(!loadingGrid.hasAttribute('aria-busy')&&!frame){
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(start);});
   }
  });
  observer.observe(loadingGrid,{attributes:true,attributeFilter:['aria-busy']});
  deadline=setTimeout(start,1200);
 }else playback();
 return ()=>{
  stopWaiting();
  attempt++;
  document.removeEventListener('visibilitychange',playback);
  reduced.removeEventListener('change',playback);
  connection?.removeEventListener?.('change',playback);
  video.onerror=video.onplaying=null;
  video.pause();video.removeAttribute('src');video.load();video.remove();
 };
}
