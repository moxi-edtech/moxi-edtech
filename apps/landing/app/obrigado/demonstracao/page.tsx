import type { Metadata } from 'next'
import { CommercialThanks } from '../CommercialThanks'
export const metadata:Metadata={title:'Pedido recebido | KLASSE',robots:{index:false,follow:false}}
export const dynamic='force-dynamic'
export default function Page(){return <CommercialThanks intent="demonstracao"/>}
