import { getThread,postThread } from "@/lib/support/thread-server";
export const dynamic="force-dynamic";
export const GET=(request:Request)=>getThread(request,"school");
export const POST=(request:Request)=>postThread(request,"school");
