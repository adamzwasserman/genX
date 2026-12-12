/**
 * domx-bridge.js - Centralized MutationObserver bridge for genX
 *
 * Uses domx's shared observer instead of creating per-module observers.
 * This eliminates duplication and provides a single, efficient MutationObserver
 * for all genX modules (fmtx, accx, bindx, loadx, navx, dragx).
 *
 * @module domx-bridge
 * @version 1.0.0
 */
(function(window) {
    'use strict';

    // Module subscriptions registry
    const subscriptions = new Map();

    // Single unsubscribe function from domx
    let domxUnsubscribe = null;

    // Whether we've connected to domx
    let connected = false;

    let childRoutes = new Map();
    let filteredChildSubscribers = 0;

    function refreshChildRoutes() {
        childRoutes = new Map();
        filteredChildSubscribers = 0;
        for (const subscription of subscriptions.values()) {
            const { childList, attributeFilter } = subscription.options;
            if (!childList || attributeFilter.length === 0) continue;
            filteredChildSubscribers++;
            for (const prefix of attributeFilter) {
                const key = prefix[0] ?? '';
                if (!childRoutes.has(key)) childRoutes.set(key, []);
                childRoutes.get(key).push({ prefix, subscription });
            }
        }
    }

    function matchElement(element, matched) {
        const wildcardRoutes = childRoutes.get('');
        if (element.attributes.length && wildcardRoutes) {
            for (const { subscription } of wildcardRoutes) matched.add(subscription);
        }
        for (const attribute of element.attributes) {
            const name = attribute.name;
            const routes = childRoutes.get(name[0]);
            if (!routes) continue;
            for (const { prefix, subscription } of routes) {
                if (name.startsWith(prefix)) matched.add(subscription);
            }
        }
    }

    function matchAddedNodes(addedNodes) {
        const matched = new Set();
        if (!filteredChildSubscribers) return matched;
        for (const node of addedNodes) {
            if (node.nodeType !== 1) continue;
            matchElement(node, matched);
            if (matched.size === filteredChildSubscribers) break;
            for (const descendant of node.querySelectorAll('*')) {
                matchElement(descendant, matched);
                if (matched.size === filteredChildSubscribers) return matched;
            }
        }
        return matched;
    }

    function handleMutations(mutations) {
        const batches = Array.from(subscriptions, ([moduleId, subscription]) => ({
            moduleId, subscription, records: []
        }));
        for (const mutation of mutations) {
            const isChildList = mutation.type === 'childList';
            const matched = isChildList ? matchAddedNodes(mutation.addedNodes || []) : null;
            for (const { subscription, records } of batches) {
                const { attributeFilter, childList } = subscription.options;
                if (isChildList) {
                    if (childList && (!attributeFilter.length || matched.has(subscription))) records.push(mutation);
                } else if (!attributeFilter.length || mutation.type === 'characterData'
                    || (mutation.type === 'attributes' && mutation.attributeName
                        && attributeFilter.some(prefix => mutation.attributeName.startsWith(prefix)))) {
                    records.push(mutation);
                }
            }
        }
        for (const { moduleId, subscription, records } of batches) {
            if (!records.length || subscriptions.get(moduleId) !== subscription) continue;
            const { callback } = subscription;
            try {
                callback(records);
            } catch (error) {
                window.dispatchEvent(new CustomEvent('genx:error', {
                    detail: { module: moduleId, error }
                }));
            }
        }
    }

    /**
     * Connect to domx - called when first subscription is made
     */
    function connect() {
        if (connected || subscriptions.size === 0) return;

        const domx = window.domx;
        if (!domx || typeof domx.on !== 'function') {
            // No domx on the page: the bridge ships inside bootloader.min.js, so this is
            // the normal standalone path, not an error. Use one native observer instead.
            createFallbackObserver();
            return;
        }

        domxUnsubscribe = domx.on(handleMutations);
        connected = true;
    }

    /**
     * Fallback observer for when domx is not available
     * Used primarily for testing or standalone usage
     */
    function createFallbackObserver() {
        const observer = new MutationObserver(handleMutations);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true
        });

        domxUnsubscribe = () => observer.disconnect();
        connected = true;
    }

    /**
     * Subscribe a module to receive mutation notifications
     *
     * @param {string} moduleId - Unique identifier for the module (e.g., 'fmtx', 'accx')
     * @param {Function} callback - Function to call with filtered mutations
     * @param {Object} options - Subscription options
     * @param {string[]} [options.attributeFilter] - Attribute prefixes to watch (e.g., ['fx-'])
     * @param {boolean} [options.childList] - Whether to receive childList mutations
     * @returns {Function} Unsubscribe function
     */
    function subscribe(moduleId, callback, options = {}) {
        if (typeof callback !== 'function') {
            throw new Error(`[domx-bridge] Callback must be a function for module ${moduleId}`);
        }

        // Store subscription
        const subscription = {
            callback,
            options: {
                attributeFilter: [...(options.attributeFilter ?? [])],
                childList: options.childList !== false
            }
        };
        subscriptions.set(moduleId, subscription);
        refreshChildRoutes();

        // Connect to domx if not already connected
        if (!connected && subscriptions.size === 1) {
            // Wait for DOM to be ready
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', connect, { once: true });
            } else {
                connect();
            }
        }

        // Return unsubscribe function
        return function unsubscribe() {
            if (subscriptions.get(moduleId) !== subscription) return;
            subscriptions.delete(moduleId);
            refreshChildRoutes();

            // If no more subscriptions, disconnect from domx
            if (subscriptions.size === 0 && domxUnsubscribe) {
                domxUnsubscribe();
                domxUnsubscribe = null;
                connected = false;
            }
        };
    }

    /**
     * Unsubscribe a module by ID
     * @param {string} moduleId - Module identifier to unsubscribe
     */
    function unsubscribe(moduleId) {
        subscriptions.delete(moduleId);
        refreshChildRoutes();

        if (subscriptions.size === 0 && domxUnsubscribe) {
            domxUnsubscribe();
            domxUnsubscribe = null;
            connected = false;
        }
    }

    /**
     * Check if a module is currently subscribed
     * @param {string} moduleId - Module identifier to check
     * @returns {boolean} Whether the module is subscribed
     */
    function isSubscribed(moduleId) {
        return subscriptions.has(moduleId);
    }

    /**
     * Get current subscription count (for debugging/testing)
     * @returns {number} Number of active subscriptions
     */
    function getSubscriptionCount() {
        return subscriptions.size;
    }

    // Export to window for IIFE modules
    window.domxBridge = {
        subscribe,
        unsubscribe,
        isSubscribed,
        getSubscriptionCount
    };

    // Also support ES module environments
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = window.domxBridge;
    }

})(typeof window !== 'undefined' ? window : this);
