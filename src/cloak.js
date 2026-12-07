/**
 * genX Cloak: opt-in FOUC (format-on-load flash) remover.
 * @version 1.0.0
 *
 * genX serves raw values and formats them on the client, so there is a one-to-two
 * frame window where the raw value ("871580000000") paints before genX rewrites it
 * ("$871.58B"). This module hides genX-marked elements until genX has processed them,
 * so the raw value never flashes, while guaranteeing the cloak can never outlive genX.
 *
 * It is a GENERAL continuous-reconciliation primitive: it watches the DOM for any genX
 * marker appearing (initial parse AND later HTMX/dynamic swaps, uniformly) and reveals
 * each element the instant its module stamps its done-marker. Shipped wired to
 * fx-format -> fx-raw; other modules plug in by declaring their own {mark, done} pair.
 *
 * A page can install an inline pre-paint rule and watchdog before the deferred
 * bootloader. The runtime takes over without restarting the initial deadline.
 * A synchronously loaded standalone cloak also works without that handoff.
 *
 * genx:ready does not reveal blindly. Content can arrive between the bootloader's scan
 * and genx:ready (an HTMX swap replayed after a reload, for example), so at ready the
 * cloak hands every still-cloaked element to genx.rescan() and lets each one reveal on
 * its done-marker. Anything still not done after cloakTimeoutMs reveals raw.
 *
 * Principles applied:
 * - Configuration as Parameters: config resolved once at the boundary (init).
 * - No Implicit Defaults (Rule 14): absence of cloakTimeoutMs is a named case resolved
 *   explicitly in resolveCloakConfig, exercised by a test, not an `=` default.
 * - Pure Functions: resolve/build/select/collect are input-in, output-out.
 * - I/O at the Boundary: DOM mutation and timers live only in the lifecycle functions.
 * - Declarative reveal: an element reveals itself via CSS the instant it gains fx-raw;
 *   no per-element JavaScript on the happy path.
 */
(function () {
    'use strict';

    // --- Constants ---

    // 1500ms sits comfortably above the observed live format-pass time (247-512ms on
    // the CDN), so the failsafe is a genuine last resort rather than a routine racer
    // against formatting. genx:error still lifts the cloak immediately on a real failure.
    const DEFAULT_TIMEOUT_MS = 1500;
    const DEFAULT_MARKERS = [{ mark: 'fx-format', done: 'fx-raw' }];
    // Generic failsafe escape: force-revealed elements gain this attribute. It is module
    // -agnostic on purpose: the watchdog cannot synthesise a valid per-module done value,
    // so it reveals via a neutral marker that genX still ignores when it later processes.
    const UNCLOAK_ATTR = 'genx-uncloak';

    // --- Pure Functions ---

    /** Resolve genxConfig into an explicit cloak plan. Absence is a named case here. */
    const resolveCloakConfig = (genxConfig) => {
        const cfg = genxConfig || {};
        const timeoutMs = cfg.cloakTimeoutMs === undefined ? DEFAULT_TIMEOUT_MS : cfg.cloakTimeoutMs;
        return {
            enabled: cfg.cloak === true,
            timeoutMs,
            markers: cfg.cloakMarkers || DEFAULT_MARKERS
        };
    };

    /** One selector clause per marker: hidden while not-done and not force-revealed. */
    const markerClause = (m) => `[${m.mark}]:not([${m.done}]):not([${UNCLOAK_ATTR}])`;

    /** Selector matching every element that is still cloaked. Pure. */
    const cloakSelector = (markers) => markers.map(markerClause).join(',');

    /** The persistent cloak stylesheet text. visibility (not display) reserves layout. */
    const buildCloakCss = (markers) => `${cloakSelector(markers)}{visibility:hidden}`;

    /** Extract still-cloaked elements from a set of inserted nodes. Pure over the DOM. */
    const collectCloakable = (nodes, selector) => {
        const out = [];
        const seen = new Set();
        const add = (el) => { if (!seen.has(el)) { seen.add(el); out.push(el); } };
        for (const node of nodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.matches && node.matches(selector)) add(node);
            if (node.querySelectorAll) node.querySelectorAll(selector).forEach(add);
        }
        return out;
    };

    // --- I/O at the Boundary (DOM + timers) ---

    /** Inject the persistent cloak stylesheet synchronously. Returns the style element. */
    const installCloakStyle = (doc, css) => {
        const style = doc.createElement('style');
        style.setAttribute('data-genx-cloak', '');
        style.textContent = css;
        (doc.head || doc.documentElement).appendChild(style);
        return style;
    };

    /** Force-reveal one element (idempotent): show its raw value despite not being done. */
    const revealElement = (el) => {
        if (el && el.setAttribute) el.setAttribute(UNCLOAK_ATTR, '');
    };

    /** Force-reveal every element that is currently still cloaked. */
    const revealAll = (doc, selector) => {
        doc.querySelectorAll(selector).forEach(revealElement);
    };

    /** Force-reveal those of `elements` that are still cloaked (skips finished ones). */
    const revealPending = (elements, selector) => {
        for (const el of elements) {
            if (el.matches && el.matches(selector)) revealElement(el);
        }
    };

    // --- Lifecycle (the single boundary that wires pure logic to DOM + time) ---

    /**
     * Install the cloak and its fail-open machinery: the single boundary wiring the pure
     * logic to the DOM and timers. Runs synchronously on load; a no-op (returns null) when
     * cloak is disabled, which is the default.
     *
     * @param {Window}   win - boundary source: reads win.genxConfig and uses win.setTimeout,
     *   win.MutationObserver, win.addEventListener (passed in so tests can inject them).
     * @param {Document} doc - document to cloak: the <style> is injected into its <head> and
     *   its documentElement is observed for genX markers appearing (initial parse and swaps).
     * @returns {?{reveal: function, selector: string, observer: MutationObserver, destroy: function}} null when
     *   disabled; otherwise a handle: reveal() one-shot force-lifts the whole cloak, selector
     *   is the still-cloaked predicate, observer is the live fail-open watchdog.
     *
     * On genx:ready, elements still cloaked are formatted through win.genx.rescan (the same
     * path as a manual rescan) and reveal on their done-marker; any not done within
     * timeoutMs reveal raw. Without a rescan function, ready reveals at once, as before.
     */
    const init = (win, doc) => {
        const cfg = resolveCloakConfig(win.genxConfig);
        if (!cfg.enabled) return null;

        const selector = cloakSelector(cfg.markers);
        const prepaint = win.genxPrepaintCloak;
        const remaining = prepaint ? Math.max(0, prepaint.deadline - win.performance.now()) : cfg.timeoutMs;
        if (remaining === 0) revealAll(doc, selector);
        const style = installCloakStyle(doc, buildCloakCss(cfg.markers));
        const timers = new Set();
        const schedule = (callback, delay = cfg.timeoutMs) => {
            const timer = win.setTimeout(() => {
                timers.delete(timer);
                callback();
            }, delay);
            timers.add(timer);
        };
        let active = true;

        // One-shot global reveal: lifts the cloak from everything currently hidden.
        let revealed = false;
        const revealEverything = () => {
            if (revealed) return;
            revealed = true;
            revealAll(doc, selector);
        };

        // Per-batch fail-open: each batch of cloaked elements that appears gets its own
        // timer, so a batch inserted at T=0 and a swap inserted at T=10s each reveal
        // within timeoutMs if genX never stamps them. This is the half CSS cannot do.
        // Re-check the selector at fire time so an element genX has since finished (it
        // now carries its done-marker) is NOT stamped with a redundant failsafe escape.
        const armReveal = (elements, delay = cfg.timeoutMs) => {
            if (elements.length === 0) return;
            schedule(() => revealPending(elements, selector), delay);
        };

        // genX is ready: format what is still cloaked before revealing it. An element can
        // arrive after the bootloader's scan but before ready (a swap replayed on reload),
        // so ready alone does not mean it was formatted. Hand those to genx.rescan and let
        // each reveal on its done-marker; the timer reveals any that never get one, and a
        // failed rescan reveals them at once. With no rescan to call, reveal at once.
        const formatThenReveal = () => {
            if (revealed) return;
            revealed = true;
            const pending = Array.from(doc.querySelectorAll(selector));
            if (pending.length === 0) return;
            const rescan = win.genx && win.genx.rescan;
            if (typeof rescan !== 'function') {
                revealPending(pending, selector);
                return;
            }
            armReveal(pending);
            let run;
            try {
                run = Promise.resolve(rescan.call(win.genx, pending));
            } catch (err) {
                run = Promise.reject(err);
            }
            run.catch(() => {
                if (active) revealPending(pending, selector);
            });
        };

        // The watchdog: the one signal that survives a dead bootloader. It watches for
        // genX markers appearing: initial body parse and later swaps, the same path.
        const observer = new win.MutationObserver((records) => {
            const appeared = [];
            for (const rec of records) {
                for (const node of rec.addedNodes) appeared.push(node);
            }
            armReveal(collectCloakable(appeared, selector));
        });
        observer.observe(doc.documentElement, { childList: true, subtree: true });

        // Absolute ceiling for elements already present at install time: if genX never
        // runs at all, the whole cloak lifts by timeoutMs regardless of the observer.
        schedule(revealEverything, remaining);
        if (prepaint) {
            // Ready can schedule a rescan, but the initial elements keep their original deadline.
            armReveal(Array.from(doc.querySelectorAll(selector)), remaining);
            prepaint.release();
        }

        // Fast paths, sooner than the ceiling: ready formats then reveals; error reveals.
        win.addEventListener('genx:ready', formatThenReveal, { once: true });
        const onModuleError = event => {
            const module = event.detail?.module;
            if (module && !cfg.markers.some(marker => marker.mark.startsWith(`${module}-`))) return;
            win.removeEventListener('genx:error', onModuleError);
            revealEverything();
        };
        win.addEventListener('genx:error', onModuleError);

        const destroy = () => {
            active = false;
            observer.disconnect();
            for (const timer of timers) win.clearTimeout(timer);
            timers.clear();
            win.removeEventListener('genx:ready', formatThenReveal);
            win.removeEventListener('genx:error', onModuleError);
            style.remove();
        };
        return { reveal: revealEverything, selector, observer, destroy };
    };

    // --- Exports ---

    const api = {
        version: '1.0.0',
        resolveCloakConfig, cloakSelector, buildCloakCss, collectCloakable,
        installCloakStyle, revealElement, revealAll, revealPending, init
    };

    if (typeof window !== 'undefined' && !window.genxCloak) {
        window.genxCloak = api;
        // Run synchronously on load. When cloak is off (the default), init is a no-op.
        if (window.document) init(window, window.document);
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})();
