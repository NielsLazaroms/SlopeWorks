# SlopeWorks on the platform cluster

Next to the FTP hosting (`DEPLOY.md`, `.github/workflows/main.yml`), SlopeWorks runs on the
platform cluster (github.com/Mxndarijn/platform-manager, namespace `app-slopeworks`), where the
owner edits the texts in MnWebManager (site `slopeworks`). Until the domains' DNS points at the
cluster, it is there on three test addresses, one per build:

| Test address | Build | Becomes |
|---|---|---|
| https://slopeworks.mn-platform.nl | `.nl` (Dutch) | slopeworks.nl |
| https://slopeworks-be.mn-platform.nl | `.be` (Dutch) | slopeworks.be |
| https://slopeworks-eu.mn-platform.nl | `.eu` (English) | slopeworks.eu |

## How it works

- **One image, three builds.** The `Dockerfile` runs `npm run build:all` and puts the three
  `browser/` folders in `/usr/share/nginx/html/{nl,be,eu}`. nginx picks the folder from the host
  name (`deploy/nginx/default.conf.template`), so every domain keeps its own language, canonical
  URL, `robots.txt`, `sitemap.xml` and `llms.txt`, exactly as on the FTP hosting. The runtime
  language still comes from `domainLocaleMap` in `public/mn-config.json5`, which lists the test
  addresses too.
- **The `.htaccess` rules in nginx form:** www → bare domain (301), `/faq` → `/faq/` (301), the
  old `/vs-reisbureaus` → `/vergelijken/` (301), `404.html` with status 404, the same caching.
- **Content.** nginx serves `/mn-config.json5` and `/assets/i18n/*.json` from MnWebManager
  (`content.mn-platform.nl/sites/slopeworks`, cached 10 s), and the copy baked into the image
  when the manager can't be reached (`X-Content-Source: manager|baked`). A publish in the manager
  is visible on the next page load; the prerendered HTML catches up with the next build.
- **Deploy.** `.github/workflows/deploy-cluster.yml`, on a push to `main`, a publish in the
  manager (`repository_dispatch`) or by hand:
  1. `tools/ci-sync-content.mjs`: uploads this commit's content files to the manager as the
     site's base and fetches what is published (the owner's edits over that base), which the
     build prerenders;
  2. builds and pushes `hephasoft/slopeworks-site:<time>-<sha>-c<content hash>`; the Firebase
     values reach the build as a BuildKit secret;
  3. the manager sets that tag on the Deployment `slopeworks-site` (GitHub's runners can't reach
     the cluster's API) and the workflow waits until the new pod serves;
  4. checks that each test address serves its own build.

## Secrets (GitHub)

`DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (may push to `hephasoft/slopeworks-site`),
`MN_DEPLOY_TOKEN` (the site's deploy token in the manager) and the six `FIREBASE_*`. Without the
first three the workflow does nothing.

## The Kubernetes objects

`deploy/k8s/` (Deployment, Service, Ingress) is applied by hand when it changes, with the
namespace's deployer kubeconfig from platform-manager:

    kubectl --kubeconfig <platform-manager>/apps/slopeworks/deployer.kubeconfig apply -k deploy/k8s

That puts the placeholder image `:init` back: run the workflow by hand afterwards (or
`kubectl set image deployment/slopeworks-site nginx=docker.io/hephasoft/slopeworks-site:<tag>`).
The pull secret `dockerhub` (a read-only Docker Hub token) was made once in the namespace.

## Moving a domain here

In MnWebManager, SlopeWorks → Settings → Addresses: add the domain (`https://slopeworks.eu`) with
its language and tick "On the cluster". The manager puts it, with its www and its own
certificate, in the Ingress `slopeworks-site-domains` and shows what the DNS must say and where
the domain stands. One domain at a time (`.eu` first, least traffic):
1. lower the TTL of its A/AAAA records a day ahead;
2. tick "On the cluster" for it in the manager;
3. at the registrar, point A (`@` and `www`) at 77.42.22.102 and delete the AAAA records.
   **Leave MX, SPF, DKIM and other TXT records alone**: the mail stays where it is;
4. wait for "Live" in the manager, check the site, then submit the sitemap in Search Console;
5. when all three are moved, remove `main.yml`'s FTP steps and the `FTP_*` secrets.
