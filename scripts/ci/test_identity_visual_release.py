import unittest
from identity_visual_release import ACCOUNT, BRANCH, HOST, WORKER, require_context, validate_worker, validate_access

class TestVisualRelease(unittest.TestCase):
    def test_ref_fence(self):
        env={"GITHUB_REF":BRANCH,"GITHUB_REPOSITORY":"moxi-edtech/moxi-edtech","GITHUB_EVENT_NAME":"push",
             "CLOUDFLARE_ACCOUNT_ID":ACCOUNT,"CLOUDFLARE_API_TOKEN":"synthetic"}
        require_context(env)
        for key,value in [("GITHUB_REF","refs/heads/main"),("GITHUB_EVENT_NAME","pull_request"),("CLOUDFLARE_ACCOUNT_ID","wrong")]:
            with self.assertRaises(RuntimeError):require_context({**env,key:value})

    def test_only_reserved_static_worker(self):
        state={"enabled":True,"previews_enabled":False}
        validate_worker({"bindings":[{"type":"assets"}]},state,[])
        for settings,subdomain,domains in [
            ({"bindings":[{"type":"secret_text"}]},state,[]),
            ({"bindings":[]},{**state,"previews_enabled":True},[]),
            ({"bindings":[]},{"enabled":False,"previews_enabled":False},[]),
            ({"bindings":[]},state,[{"service":WORKER}])]:
            with self.assertRaises(RuntimeError):validate_worker(settings,subdomain,domains)

    def test_access_fail_closed(self):
        apps=[{"domain":HOST,"type":"self_hosted"}]
        policy={"decision":"allow","include":[{"email":{"email":"operator@example.invalid"}}]}
        team="test.cloudflareaccess.com"
        target="https://"+team+"/cdn-cgi/access/login/"+HOST
        validate_access(apps,[policy],team,302,target)
        for a,p,status,location in [
            ([],[policy],302,target),
            (apps,[],302,target),
            (apps,[{**policy,"decision":"bypass"}],302,target),
            (apps,[{**policy,"include":[{"everyone":{}}]}],302,target),
            (apps,[policy],200,""),
            (apps,[policy],302,"https://other.invalid/cdn-cgi/access/login/")]:
            with self.assertRaises(RuntimeError):validate_access(a,p,team,status,location)

if __name__=="__main__":unittest.main()
