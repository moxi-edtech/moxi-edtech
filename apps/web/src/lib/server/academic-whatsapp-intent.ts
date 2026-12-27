export function isAcademicWhatsappStopIntent(input:unknown){
  if(typeof input!=="string")return false;
  const t=input.trim().toLocaleLowerCase("pt").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[.!?]+$/,"");
  return ["parar","stop","parar avisos","cancelar avisos","deixar de receber avisos","nao quero receber avisos"].includes(t);
}
