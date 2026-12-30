import {useEffect,useRef} from "react";

/** An invalidated read cannot write back to a newer CRM context. */
export function useCrmReadRequest(){
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 return active;
}
