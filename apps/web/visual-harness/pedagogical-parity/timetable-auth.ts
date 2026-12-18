import {createClient as createBrowserClient} from "../../src/lib/supabaseClient";

// Only this isolated story has synthetic identities. Keep other parity
// scenarios on the original browser client.
const configuredClients=new WeakSet<object>();
export function createClient(){
 const client=createBrowserClient();
 const params=new URLSearchParams(window.location.search);
 if(params.get("module")!=="turmas"||configuredClients.has(client))return client;
 configuredClients.add(client);
 const subscribe=client.auth.onAuthStateChange.bind(client.auth);
 const actorId="00000000-0000-4000-8000-000000000006";
 const onAuthStateChange:typeof client.auth.onAuthStateChange=callback=>{
   const subscription=subscribe(event=>{
     if(event==="INITIAL_SESSION"){
       void callback(event,{user:{id:actorId}} as Parameters<typeof callback>[1]);
     }
   });
   return subscription;
 };
 client.auth.onAuthStateChange=onAuthStateChange;
 return client;
}
