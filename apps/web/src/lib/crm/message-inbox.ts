import {z} from "zod";
export const messageReadSchema=z.object({ids:z.array(z.string().uuid()).min(1).max(100)}).strict();
export type InboxMessage={id:string;sender_type:string;sender_name:string;message:string;created_at:string|null;unread?:boolean};
export type Inbox={status:string;messages:InboxMessage[];unread:number};
export const unreadLabel=(count:number)=>count===1?"1 mensagem não lida":count+" mensagens não lidas";
export function unreadMessageIds(messages:InboxMessage[]){return [...new Set(messages.filter(m=>m.unread===true).map(m=>m.id))].slice(0,100);}
