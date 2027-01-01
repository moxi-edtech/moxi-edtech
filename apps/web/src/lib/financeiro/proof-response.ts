import "server-only";
import { NextResponse } from "next/server";
import { proofExtension } from "@/lib/financeiro/manual-proof";

/** Um comprovativo privado: abre no browser só se for mesmo PDF ou imagem. */
export async function proofResponse(proof:Blob){
    const safeMime=Boolean(proofExtension(proof.type,new Uint8Array(await proof.slice(0,12).arrayBuffer())));
    return new NextResponse(proof.stream(),{headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","Content-Type":safeMime?proof.type:"application/octet-stream","Content-Disposition":safeMime?"inline":"attachment","X-Content-Type-Options":"nosniff","Content-Security-Policy":safeMime?"default-src 'none'; frame-ancestors 'self'":"sandbox; default-src 'none'"}});
}
