# PR 678 · sessões isoladas

P0_CHECKLIST sem falhas. Base 90d429747.

```diff
+# Independent GoTrue sessions in the disposable project only. The negative
+# control has the same school claim but no membership in that school.
+def parity_session(is_director):
+ address="parity-"+uuid.uuid4().hex+"@example.invalid"
+ secret=secrets.token_urlsafe(32)+"Aa!1"
+ created=http("/auth/v1/admin/users",service,{"email":address,"password":secret,"email_confirm":True,"app_metadata":{"escola_id":school}},key=service)
+ assert created[0] in (200,201),created[0]
+ uid=str(uuid.UUID((created[1].get("user") or created[1])["id"]))
+ if is_director:
+  sql(f"""INSERT INTO public.profiles(user_id,role) VALUES('{uid}','admin_financeiro');
+  INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('{school}','{uid}','k12','admin_financeiro');""")
+ else:
+  sql(f"INSERT INTO public.profiles(user_id,role) VALUES('{uid}','professor')")
+ status,session=http("/auth/v1/token?grant_type=password",anon,{"email":address,"password":secret})
+ assert status==200 and session["user"]["id"]==uid
+ signed=session["access_token"]
+ assert len(signed.split("."))==3 and signed!=token
+ return uid,signed
+dg_id,dg_token=parity_session(True)
+negative_id,negative_token=parity_session(False)
+assert len({actor,dg_id,negative_id})==3
+dg=ok(rpc("klasse_institutional_membership_authority",dg_token,{"p_school":school}))
+assert dg and dg["user_id"]==dg_id and dg["school_id"]==school
+assert dg["membership_role"]=="admin_financeiro" and dg["portal"]==authority["portal"]=="operacoes"
+assert "finance.summary" in dg["capabilities"] and "finance.summary" not in authority["capabilities"]
+assert ok(rpc("klasse_institutional_membership_authority",negative_token,{"p_school":school})) is None
+for control in (dg_token,negative_token):
+ assert ok(rpc("klasse_institutional_membership_authority",control,{"p_school":other})) is None
+ status,problem=rpc("klasse_pedagogical_occupancy_v1",control,{"p_school":school,"p_year":year,"p_page":1,"p_size":1})
+ assert status==403 and problem.get("code")=="42501" and problem.get("message")=="PEDAGOGICAL_OCCUPANCY_FORBIDDEN",status
+print("PASS independent DG, DP and nonmember JWT sessions, financial capability separation and DP-only occupancy denial")
+next_page=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":2,"p_size":1}))
+assert next_page["total"]==2 and len(next_page["items"])==len(occupancy["items"])==1
+assert next_page["items"][0]["id"] not in {outside,occupancy["items"][0]["id"]}
+second=ok(rpc("klasse_institutional_membership_authority",dg_token,{"p_school":school}))
+assert second==dg
+print("PASS DP revocation leaves the independent DG session intact")
+### Matriz JWT isolada · implementação 90d429747
+A suite `pedagogical_documents_agenda_http.py` usa GoTrue, PostgREST e Storage descartáveis. O controlo sem vínculo recebe a mesma escola no token. Espera-se autoridade nula para ele, competência financeira apenas na DG entre os directores, rejeição 42501 de ambos os controlos na RPC exclusiva do DP, duas páginas sem a turma do outro polo e sessão DG válida após revogar a do DP. O resultado deve ser lido na execução do SHA da PR. A fixture reduzida não comprova as páginas Next.js, o PDF completo ou a virada anual alojada.
```
