// ---- SMaHT: keep "Back to sign in" on an expired sign-in inside SMaHT ----
// Add this function to the SRCE Okta-hosted sign-in page and wire it after
// `oktaSignIn` is constructed, outside any app-specific rendering block.
// Replace the two tenant-specific values below before publishing. Include only
// callback origins registered on this tenant's SMaHT SPA client.
function smahtExpiredBackLink(signIn, getRequestContext, storage, container) {
    var SMAHT_CLIENT = 'REPLACE_WITH_THIS_TENANT_SMAHT_SPA_CLIENT_ID';
    var SMAHT_ORIGINS = ['https://REPLACE_WITH_REGISTERED_PORTAL_HOST'];
    var CALLBACK_PATH = '/okta/callback';
    var KEY = 'smahtPortalOrigin';

    function allowed(origin) { return SMAHT_ORIGINS.indexOf(origin) > -1; }

    var context = null;
    try { context = getRequestContext(); } catch (e) { context = null; }
    var appId = context && context.app && context.app.value && context.app.value.id;

    var origin = null;
    if (appId === SMAHT_CLIENT) {
        try {
            var request = context.authentication && context.authentication.request;
            var callback = new URL(request.redirect_uri);
            if (callback.pathname === CALLBACK_PATH && allowed(callback.origin)) { origin = callback.origin; }
        } catch (e) { origin = null; }
        try { if (origin) { storage.setItem(KEY, origin); } else { storage.removeItem(KEY); } } catch (e) {}
    } else if (appId) {
        try { storage.removeItem(KEY); } catch (e) {}
    } else {
        try { var remembered = storage.getItem(KEY); origin = allowed(remembered) ? remembered : null; } catch (e) {}
    }
    if (!origin || !container) { return; }

    var orgRoot = new URL(signIn.options.baseUrl).origin;
    function apply() {
        var links = container.querySelectorAll('a[data-se="go-back"]');
        for (var i = 0; i < links.length; i++) {
            var href = links[i].getAttribute('href');
            var target;
            try { target = new URL(href, window.location.href); } catch (e) { continue; }
            // Only rewrite the widget's org-root fallback; preserve other links.
            if (target.origin === orgRoot && (target.pathname === '/' || target.pathname === '') && !target.search) {
                links[i].setAttribute('href', origin + '/');
            }
        }
    }
    signIn.on('afterRender', apply);
    if (window.MutationObserver) {
        new MutationObserver(apply).observe(container, { childList: true, subtree: true });
    }
    apply();
}

// Add after `oktaSignIn` is created, outside the SMaHT-only block:
// try {
//     smahtExpiredBackLink(oktaSignIn, OktaUtil.getRequestContext, window.sessionStorage,
//         document.getElementById('okta-login-container'));
// } catch (e) {}
