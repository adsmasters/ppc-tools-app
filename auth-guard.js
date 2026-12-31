// AdsMasters PPC Tools - Auth Guard
// Include after supabase-js CDN in every tool page

const SUPABASE_URL = 'https://moxvqkisroonmdinmjat.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rp8junCxd7plt5ObRO3a1A_9Ng2zHZa';

const ALL_TOOLS = ['dashboard', 'campaign-creator', 'audit', 'negative-manager', 'keyword-harvesting', 'wasted-spend', 'bid-optimizer', 'asin-optimizer', 'time-of-day', 'tacos-analyse', 'impression-share', 'invoices', 'contact', 'tutorials'];
const PUBLIC_PAGES = ['index', 'landing', 'pricing', 'reset-password', 'help', 'login'];

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Hide body until auth check completes (wait for DOM if script is in <head>)
if (document.body) {
    document.body.style.visibility = 'hidden';
} else {
    document.addEventListener('DOMContentLoaded', () => { document.body.style.visibility = 'hidden'; });
}

(async () => {
    // Wait for body to exist
    while (!document.body) await new Promise(r => setTimeout(r, 10));
    const { data: { session } } = await sb.auth.getSession();
    const currentPage = location.pathname.split('/').pop().replace('.html', '') || 'index';

    // Public pages don't need auth
    if (PUBLIC_PAGES.includes(currentPage)) {
        document.body.style.visibility = 'visible';
        return;
    }

    // Not logged in -> redirect to login
    if (!session) {
        location.href = 'login.html';
        return;
    }

    // Who may use the tools (free for clients of AdsMasters since 30 Dec 2026). access_source:
    //   free    had access before, keeps it for good
    //   client  client of AdsMasters, checked again every 30 days (below)
    //   stripe  old paid subscription, runs until its end
    // Same rule as in the edge function activate-access, which switches the access on.
    const { data: row } = await sb.from('ppc_subscriptions')
        .select('plan, status, current_period_end, access_source, updated_at')
        .eq('user_id', session.user.id)
        .single();
    const ended = row && row.current_period_end && new Date(row.current_period_end) < new Date();
    const sub = row && (row.access_source === 'free' || row.status === 'active' || row.status === 'past_due' ||
        (row.status === 'cancelled' && !ended)) ? row : null;

    // No access -> access page (it checks whether this is a client)
    if (!sub) {
        location.href = 'pricing.html';
        return;
    }

    // Check tool access
    if (!ALL_TOOLS.includes(currentPage)) {
        location.href = 'dashboard.html';
        return;
    }

    // Auth OK - expose user info and show page
    window.ppcUser = session.user;
    window.ppcPlan = sub.plan;
    window.ppcSub = sub;
    document.body.style.visibility = 'visible';

    // Client account: ask again after 30 days whether this is still a client. Only a clear no ends the access,
    // a technical problem never does.
    if (sub.access_source === 'client' && Date.now() - new Date(sub.updated_at).getTime() > 30 * 86400000) {
        fetch(SUPABASE_URL + '/functions/v1/activate-access', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + session.access_token, 'apikey': SUPABASE_ANON_KEY },
        })
            .then(r => r.ok ? r.json() : null)
            .then(d => { if (d && d.access === false) location.href = 'pricing.html'; })
            .catch(() => {});
    }

    // Append legal footer to all authenticated pages
    const footer = document.createElement('footer');
    footer.style.cssText = 'text-align:center;padding:24px 0 32px;font-size:12px;border-top:1px solid var(--border,#e0e0e0);margin-top:48px;';
    footer.innerHTML = `
        <a href="agb.html" style="color:var(--text-secondary,#888);text-decoration:none;margin:0 12px;">AGB</a>
        <a href="datenschutz.html" style="color:var(--text-secondary,#888);text-decoration:none;margin:0 12px;">Datenschutz</a>
        <a href="impressum.html" style="color:var(--text-secondary,#888);text-decoration:none;margin:0 12px;">Impressum</a>
        <a href="contact.html" style="color:var(--text-secondary,#888);text-decoration:none;margin:0 12px;">Kontakt</a>
        <span style="color:var(--text-secondary,#aaa);margin:0 12px;">© 2026 AdsMasters GmbH</span>
    `;
    document.body.appendChild(footer);
})();

// Logout helper
function ppcLogout() {
    sb.auth.signOut().then(() => {
        location.href = 'login.html';
    });
}
