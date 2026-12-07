import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";

export type BillingConfirmation = {
  reference:string;payment_id:string;school_name:string;school_nif:string|null;plan:string;method:string;
  amount_kz:number;paid_on:string;confirmed_at:string;charges:{due_on:string;period_end:string;amount_kz:number}[];
};
export async function buildSaasPaymentConfirmation(d: BillingConfirmation) {
  if(!d||!d.reference||!d.school_name||!Array.isArray(d.charges)||d.charges.length<1||d.charges.length>60||!Number.isSafeInteger(d.amount_kz)||d.amount_kz<=0||d.charges.some(c=>!Number.isSafeInteger(c.amount_kz)||c.amount_kz<=0)||d.charges.reduce((n,c)=>n+c.amount_kz,0)!==d.amount_kz)throw new Error("INVALID_CONFIRMATION");
  const doc=await PDFDocument.create();
  doc.setTitle("Confirmação de pagamento KLASSE");doc.setAuthor("KLASSE");
  const font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const green=rgb(.1216,.4196,.2314),ink=rgb(.0588,.0902,.1647),muted=rgb(.3922,.4549,.5451),gold=rgb(.89,.698,.235);
  const safe=(v:unknown)=>Array.from(String(v??"—").replace(/[\r\n\t]/g," ")).map(c=>{try{font.widthOfTextAtSize(c,10);return c}catch{return "?"}}).join("");
  const money=(v:number)=>new Intl.NumberFormat("pt-PT").format(v)+" Kz";
  const date=(v:string)=>v.split("-").reverse().join("/");
  let page:PDFPage,y=0;
  const open=()=>{page=doc.addPage([595.28,841.89]);y=790;page.drawText("KLASSE",{x:42,y,font:bold,size:24,color:green});y-=17;page.drawLine({start:{x:42,y},end:{x:553,y},color:gold,thickness:1.5});y-=30;page.drawText("Confirmação de pagamento",{x:42,y,font:bold,size:18,color:ink});y-=25;page.drawText(safe(d.reference),{x:42,y,font,size:9,color:muted});y-=27;};
  const line=(value:unknown,emphasis=false)=>{const f=emphasis?bold:font;let buffer="";const emit=()=>{if(y<95)open();page.drawText(buffer,{x:42,y,font:f,size:11,color:ink});y-=17;buffer="";};for(const c of safe(value)){if(buffer&&f.widthOfTextAtSize(buffer+c,11)>511)emit();buffer+=c;}if(buffer)emit();};
  open();
  line("Escola: "+d.school_name,true);if(d.school_nif)line("NIF: "+d.school_nif);
  line("Plano: "+d.plan);line("Método: "+(d.method==="transferencia"?"Transferência bancária":d.method));
  line("Data da transferência: "+date(d.paid_on));line("Confirmado em: "+new Intl.DateTimeFormat("pt-PT",{timeZone:"Africa/Luanda",dateStyle:"short",timeStyle:"short"}).format(new Date(d.confirmed_at)));
  y-=15;line("Mensalidades liquidadas",true);y-=3;
  for(const c of d.charges)line(date(c.due_on)+" a "+date(c.period_end)+"  |  "+money(c.amount_kz));
  y-=15;line("Total confirmado: "+money(d.amount_kz),true);
  for(const [index,p] of doc.getPages().entries()){
    p.drawLine({start:{x:42,y:66},end:{x:553,y:66},thickness:.6,color:muted});
    p.drawText("Confirmação de pagamento. Não substitui factura ou recibo fiscal.",{x:42,y:49,font,size:9,color:muted});
    p.drawText(String(index+1)+" / "+doc.getPageCount(),{x:520,y:32,font,size:9,color:muted});
  }
  return doc.save();
}
