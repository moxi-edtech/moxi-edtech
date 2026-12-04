import { getThread,postThread } from "@/lib/support/thread-server";
export const dynamic="force-dynamic";
export const GET=(request:Request)=>getThread(request,"operator");
export const POST=(request:Request)=>postThread(request,"operator");
