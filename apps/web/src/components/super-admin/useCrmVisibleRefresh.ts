"use client";
import {useEffect,useRef,type RefObject} from "react";

// Workspace panels are retained in the DOM under a hidden ancestor. Browser
// focus alone misses internal back navigation, so observe that panel as well.
export function useCrmVisibleRefresh(root:RefObject<HTMLElement|null>,refresh:()=>void,intervalMs=30_000){
 const callback=useRef(refresh);
 callback.current=refresh;
 useEffect(()=>{
  const element=root.current;
  if(!element)return;
  const panel=element.closest("[data-workspace-path]");
  let last=0;
  const run=()=>{
   if(document.visibilityState!=="visible"||element.closest("[hidden]"))return;
   const now=Date.now();
   if(now-last<750)return;
   last=now;
   callback.current();
  };
  const observer=panel?new MutationObserver(run):null;
  if(panel)observer?.observe(panel,{attributes:true,attributeFilter:["hidden"]});
  window.addEventListener("focus",run);
  window.addEventListener("pageshow",run);
  document.addEventListener("visibilitychange",run);
  const timer=window.setInterval(run,intervalMs);
  return()=>{observer?.disconnect();window.removeEventListener("focus",run);window.removeEventListener("pageshow",run);document.removeEventListener("visibilitychange",run);window.clearInterval(timer);};
 },[root,intervalMs]);
}
