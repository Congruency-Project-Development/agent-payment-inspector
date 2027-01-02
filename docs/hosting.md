# Hosting the browser app

The browser app is a folder of static files. This page describes how to host and withdraw a copy. It does not state that a hosted copy exists.

## Build and check

```sh
npm ci --ignore-scripts
npm run build:browser
```

Serve `apps/browser/dist`. `asset-manifest.json` lists every served file with its size and SHA-256. Compare the hosted files with that list after each upload.

## Response headers

The page carries its own Content Security Policy, but a policy inside a page cannot stop other sites from framing it. The host must send that protection as a header. The build writes `apps/browser/dist/_headers` with the page policy plus `frame-ancestors 'none'`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and two cross-origin headers.

Cloudflare static assets and some other hosts read `_headers` and do not serve it. On any other host, set the same headers by hand. The manifest records the file's digest as `hostHeadersSha256`. The browser tests serve the app with these headers.

## What the host can see

Payment documents stay in the browser tab. The host still receives ordinary page requests, including IP address, time and browser type. Do not add analytics, injected scripts or a proxy that rewrites the page. Any of these would change the privacy claim, and the page policy should block injected scripts.

`apps/browser/privacy.html` is the privacy notice for the copy at `https://inspector.mindcollective.eu`, and it names the company that runs that copy. If you host your own copy, replace it with your own notice before you build.

A host can add response headers that the build does not set. Cloudflare can add `Report-To` and `Nel`, which ask the browser to report failed connections to Cloudflare. On your own domain, [turn Network Error Logging off](https://developers.cloudflare.com/network-error-logging/). Some Cloudflare features set [cookies](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/) or add scripts. Bot Fight Mode can do both. Turn all such features off for this address. Check the files and headers after each upload.

## Withdraw or restore

1. Withdraw: disable every public address or delete the deployment. Some hosts give each uploaded version its own address, with a separate setting. Turn those off too.
   The change can take time to reach every server, and the page can come back for a moment after a first failure. Request the page and one script from each address repeatedly until every request has failed for at least a minute.
2. Restore: check out the last accepted commit, build it, compare the files with the recorded manifest, then upload it.
3. Check: load the page, confirm the headers, and run the README example.

The first release has no earlier version, so its only rollback is withdrawal. Visitors with the page already open keep their copy until they close the tab.
