export function registeredPaymentEmail(...values: unknown[]): string | null {
  for(const value of values){
    if(typeof value!=="string")continue;
    const email=value.trim().toLowerCase();
    if(email.length>254||!/^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email))continue;
    if(/^aluno[_-]/.test(email)&&email.endsWith("@escola.ao"))continue;
    if(/@(?:example\.(?:com|net|org)|exemplo\.com)$|\.(?:local|invalid|test|example)$/.test(email))continue;
    return email;
  }
  return null;
}
