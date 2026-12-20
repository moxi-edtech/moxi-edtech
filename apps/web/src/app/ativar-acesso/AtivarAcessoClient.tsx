"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { CheckCircle } from "lucide-react";

export function AtivarAcessoClient() {
  const [token,setToken]=useState("");
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState("");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [login,setLogin]=useState("");
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    const fragment=new URLSearchParams(window.location.hash.slice(1));
    setToken(fragment.get("token")??"");
    setReady(true);
  },[]);
  async function submit(e:React.FormEvent) {
    e.preventDefault();
    if(loading||!token||login)return;
    if(password!==confirm){setError("As senhas não coincidem.");return;}
    setError("");setLoading(true);
    try {
      const r=await fetch("/api/alunos/ativar-acesso",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,password})});
      const data=await r.json().catch(()=>null);
      if(!r.ok||!data?.ok||!data.login)throw new Error(data?.error??"Não foi possível activar.");
      setLogin(data.login);setToken("");
      window.history.replaceState(window.history.state,"",window.location.pathname);
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível activar.");}
    finally{setPassword("");setConfirm("");setLoading(false);}
  }
  return <div className="min-h-screen bg-background flex items-center justify-center p-4">
    <Card className="w-full max-w-lg rounded-xl">
      <CardHeader><CardTitle className="text-klasse-green flex gap-2 items-center"><CheckCircle className="w-5 h-5"/> Activar acesso</CardTitle>
        <CardDescription>Defina a sua senha de acesso ao KLASSE. Não é necessário BI.</CardDescription></CardHeader>
      <CardContent>
        {login ? <div className="space-y-3"><p>Acesso activado. O seu utilizador é <strong>{login}</strong>.</p><a className="block rounded-xl bg-klasse-gold text-white p-3 text-center" href="/login">Entrar no KLASSE</a></div>
        : ready&&!token ? <p className="text-sm text-muted-foreground">Solicite um novo convite de acesso à Secretaria da escola.</p>
        : <form onSubmit={submit} className="space-y-4">
          <Input label="Nova senha" type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} maxLength={72}/>
          <Input label="Confirmar senha" type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={8} maxLength={72}/>
          <p className="text-xs text-muted-foreground">Pelo menos 8 caracteres, com maiúscula, minúscula, número e símbolo.</p>
          <Button type="submit" fullWidth loading={loading} disabled={!ready||!token} className="bg-klasse-gold text-white hover:brightness-95">Activar acesso</Button>
        </form>}
        {error&&<p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
      </CardContent>
    </Card>
  </div>;
}
