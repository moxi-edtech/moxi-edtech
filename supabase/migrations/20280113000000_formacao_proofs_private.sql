-- Apply only with the authenticated proof-delivery routes deployed.
-- Existing URL columns remain unchanged: their URL is an object locator,
-- never an authorization grant. Public checkout upload remains permitted.
begin;
update storage.buckets set public = false
where id = 'formacao-comprovativos' and public is true;
commit;
