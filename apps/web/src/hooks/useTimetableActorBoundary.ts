"use client";
import {useEffect,useState} from "react";
import {createClient} from "@/lib/supabaseClient";

/** A server-confirmed editor belongs to one actor. Never rebind its local
 * contents to a subsequent login; remount and read the authorised scope. */
export function useTimetableActorBoundary(actorId?:string){
 const [invalidated,setInvalidated]=useState(false);
 useEffect(()=>{
  if(!actorId)return;
  const {data:{subscription}}=createClient().auth.onAuthStateChange((_event,session)=>{
   if(session?.user.id!==actorId)setInvalidated(true);
  });
  return ()=>subscription.unsubscribe();
 },[actorId]);
 return invalidated;
}
