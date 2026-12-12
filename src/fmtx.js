/**
 * FormatX - Succinct functional text formatting library
 * @version 2.2 (succinct refactor)
 */
(function() {
    'use strict';

    // Utils - use shared utilities from genx-common when available
    const genxKebabToCamel = window.genxCommon?.utils?.kebabToCamel;
    const kebabToCamel = genxKebabToCamel || (s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));

    // Core utils (pure, concise)
    const parseNumber = v => {
        const n = parseFloat(v); return isNaN(n) ? null : n;
    };
    // A bare YYYY-MM-DD is a calendar date. new Date() reads it as UTC midnight,
    // which shows the previous day west of UTC, so build it in local time.
    const toDate = v => {
        const m = typeof v === 'string' && v.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
    };
    const parseDate = v => {
        const d = toDate(v); return isNaN(d.getTime()) ? null : d;
    };

    const requireNumber = text => {
        const number = parseNumber(text);
        if (number === null) throw new TypeError('Supply a numeric value for fx-type');
        return number;
    };
    const scale = factor => text => requireNumber(text) * factor;
    const toUnixDate = text => new Date(requireNumber(text) * 1000);
    const toEpochDate = text => new Date(requireNumber(text));
    const toInteger = text => Math.floor(requireNumber(text));
    const asText = text => text;
    const toBoolean = (text, value) => {
        const normalized = text.trim().toLowerCase();
        if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
        if (['false', '0', 'no', 'off'].includes(normalized)) return false;
        return Boolean(value);
    };
    const toJSON = text => JSON.parse(text);
    const toArray = text => {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [parsed];
    };
    const fromCents = text => requireNumber(text) / 100;
    const toSeconds = scale(60);
    const hoursToSeconds = scale(3600);
    const fromKilobytes = scale(1000);
    const fromMegabytes = scale(1000000);
    const fromGigabytes = scale(1000000000);
    const converters = {
        auto: (_text, value) => value,
        cents: fromCents, pennies: fromCents,
        decimal: requireNumber, fraction: requireNumber,
        percentage: requireNumber, percent: requireNumber,
        date: toDate, iso: toDate, iso8601: toDate,
        unix: toUnixDate, timestamp: toUnixDate, epoch: toUnixDate,
        milliseconds: toEpochDate, ms: toEpochDate,
        seconds: requireNumber, sec: requireNumber,
        minutes: toSeconds, min: toSeconds,
        hours: hoursToSeconds, hr: hoursToSeconds,
        bytes: requireNumber, b: requireNumber,
        kilobytes: fromKilobytes, kb: fromKilobytes,
        megabytes: fromMegabytes, mb: fromMegabytes,
        gigabytes: fromGigabytes, gb: fromGigabytes,
        number: requireNumber, float: requireNumber, double: requireNumber,
        integer: toInteger, int: toInteger,
        string: asText, text: asText, str: asText,
        boolean: toBoolean, bool: toBoolean,
        object: toJSON, obj: toJSON, json: toJSON,
        array: toArray, arr: toArray,
        null: () => null, undefined: () => undefined
    };
    const convertInput = (value, type) => {
        if (type === undefined || type === null) return value;
        if (!Object.hasOwn(converters, type)) {
            throw new TypeError(`Choose a supported fx-type: ${Object.keys(converters).join(', ')}`);
        }
        return converters[type](String(value), value);
    };

    const clockDuration = ([days, hours, minutes, seconds]) => {
        const time = [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':');
        return days ? `${days}:${time}` : time;
    };
    const shortDuration = values => durationParts(values, ['d', 'h', 'm', 's'], ' ');
    const durationFormats = {
        short: shortDuration,
        human: shortDuration,
        medium: values => durationParts(values, [' day', ' hr', ' min', ' sec'], ' ', [0]),
        long: values => durationParts(values, [' day', ' hour', ' minute', ' second'], ', ', [0, 1, 2, 3]),
        compact: clockDuration,
        clock: clockDuration
    };
    const durationParts = (values, units, separator, pluralUnits = []) => {
        const parts = values.flatMap((value, index) => value
            ? [`${value}${units[index]}${value !== 1 && pluralUnits.includes(index) ? 's' : ''}`] : []);
        return parts.length ? parts.join(separator)
            : `0${units[3]}${pluralUnits.includes(3) ? 's' : ''}`;
    };
    const formatDuration = (number, requestedFormat) => {
        const format = requestedFormat ?? 'short';
        if (!Object.hasOwn(durationFormats, format)) {
            throw new RangeError(`Choose an fx-duration-format: ${Object.keys(durationFormats).join(', ')}`);
        }
        const seconds = Math.abs(number);
        return durationFormats[format]([
            Math.floor(seconds / 86400),
            Math.floor((seconds % 86400) / 3600),
            Math.floor((seconds % 3600) / 60),
            Math.floor(seconds % 60)
        ]);
    };

    const numberFormatters = new Map();
    const numberFormatterLimit = 64;
    const numberFormatter = (locale, options) => {
        // Preserve Intl coercion for callers that pass locale lists or option objects.
        if (typeof locale !== 'string' || Object.values(options).some(value =>
            value !== undefined && typeof value !== 'string' && typeof value !== 'boolean'
            && !Number.isFinite(value))) {
            return new Intl.NumberFormat(locale, options);
        }
        const key = JSON.stringify([locale, options]);
        const existing = numberFormatters.get(key);
        if (existing) return existing;
        const formatter = new Intl.NumberFormat(locale, options);
        if (numberFormatters.size === numberFormatterLimit) {
            numberFormatters.delete(numberFormatters.keys().next().value);
        }
        numberFormatters.set(key, formatter);
        return formatter;
    };

    // Each format declares its input parser alongside its implementation.
    const formatters = {
        number: ['number', ({ num, locale, decimals, rest }) => {
            return numberFormatter(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: rest.thousands !== false }).format(num);
        }],
        currency: ['number', ({ num, locale, decimals, rest }) => {
            // Without fx-decimals, use the currency's own minor units (JPY 0, USD 2).
            const digits = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
            return numberFormatter(locale, { style: 'currency', currency: rest.currency, ...digits, useGrouping: rest.thousands !== false }).format(num);
        }],
        percent: ['number', ({ num, decimals, rest, opts }) => {
            // If input type is 'percentage', value is already 0-100, don't multiply
            // If input type is 'decimal' or not specified, multiply by 100
            const isAlreadyPercent = opts.type === 'percentage' || opts.type === 'percent';
            const factor = isAlreadyPercent ? 1 : (rest.factor !== false ? 100 : 1);
            // Use explicit decimals if provided, otherwise default to 0 for percentages
            return `${(num * factor).toFixed(decimals)}%`;
        }],
        scientific: ['number', ({ num, decimals }) => {
            return num.toExponential(decimals);
        }],
        accounting: ['number', ({ num, locale, rest }) => {
            const absFmt = numberFormatter(locale, { style: 'currency', currency: rest.currency }).format(Math.abs(num));
            return num < 0 ? `(${absFmt})` : absFmt;
        }],
        abbreviated: ['number', ({ num, decimals, rest }) => {
            const abs = Math.abs(num); const d = decimals; const t = rest.threshold ?? 1000; const p = rest.prefix || ''; const s = rest.suffix || '';
            let res; if (abs >= 1e12) {
                res = (num / 1e12).toFixed(d) + 'T';
            } else if (abs >= 1e9) {
                res = (num / 1e9).toFixed(d) + 'B';
            } else if (abs >= 1e6) {
                res = (num / 1e6).toFixed(d) + 'M';
            } else if (abs >= t) {
                res = (num / 1e3).toFixed(d) + 'K';
            } else {
                res = num.toFixed(d);
            }
            return p + res + s;
        }],
        millions: ['number', ({ num, decimals, rest }) => {
            return (rest.prefix || '') + (num / 1e6).toFixed(decimals) + (rest.suffix !== false ? 'M' : '');
        }],
        billions: ['number', ({ num, decimals, rest }) => {
            return (rest.prefix || '') + (num / 1e9).toFixed(decimals) + (rest.suffix !== false ? 'B' : '');
        }],
        trillions: ['number', ({ num, decimals, rest }) => {
            return (rest.prefix || '') + (num / 1e12).toFixed(decimals) + (rest.suffix !== false ? 'T' : '');
        }],
        compact: ['number', ({ num, locale, decimals, rest }) => {
            return numberFormatter(locale, {
                notation: 'compact',
                compactDisplay: rest.long ? 'long' : 'short',
                maximumFractionDigits: decimals
            }).format(num);
        }],
        filesize: ['number', ({ num, decimals, rest }) => {
            const b = rest.binary ? 1024 : 1000;
            const u = rest.binary ? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] : ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
            if (num === 0) {
                return '0 B';
            }
            const i = Math.floor(Math.log(num) / Math.log(b));
            return `${(num / Math.pow(b, i)).toFixed(decimals)} ${u[i]}`;
        }],
        duration: ['number', ({ num, rest }) => formatDuration(num, rest.durationFormat)],
        fraction: ['number', ({ num, rest }) => {
            const den = rest.denominator ?? findBestDenominator(num); const nr = Math.round(num * den); const w = Math.floor(nr / den); const r = nr % den;
            if (r === 0) {
                return '' + w;
            } if (w === 0) {
                return `${r}/${den}`;
            } return `${w} ${r}/${den}`;
        }],
        date: ['date', ({ date, locale, rest }) => {
            const df = rest.dateFormat || rest.format || 'short'; const pat = rest.pattern;
            const fmts = {short:{month:'numeric',day:'numeric',year:'numeric'},medium:{month:'short',day:'numeric',year:'numeric'},long:{month:'long',day:'numeric',year:'numeric'},full:{weekday:'long',month:'long',day:'numeric',year:'numeric'}};
            if (df === 'iso') {
                return date.toISOString().split('T')[0];
            } if (df === 'custom' && pat) {
                return formatCustomDate(date, pat);
            } return date.toLocaleDateString(locale, fmts[df] || fmts.short);
        }],
        time: ['time', ({ date, locale, rest }) => {
            const tf = rest.timeFormat || 'short';
            const hour12 = rest.hour12 !== false && !tf.includes('24'); // Default to 12-hour unless explicitly 24-hour
            const fmts = {
                short:{hour:'numeric',minute:'numeric',hour12},
                medium:{hour:'numeric',minute:'numeric',second:'numeric',hour12},
                long:{hour:'numeric',minute:'numeric',second:'numeric',timeZoneName:'short',hour12},
                'short-24':{hour:'2-digit',minute:'2-digit',hour12:false},
                'medium-24':{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false},
                'long-24':{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short',hour12:false}
            };
            return date.toLocaleTimeString(locale, fmts[tf] || fmts.short);
        }],
        datetime: ['date', ({ date, locale }) => {
            return date.toLocaleString(locale);
        }],
        relative: ['date', ({ date }) => {
            {
                        const now = new Date();
                        const diffMs = now - date;
                        const diffSec = Math.floor(diffMs / 1000);
                        const diffMin = Math.floor(diffSec / 60);
                        const diffHour = Math.floor(diffMin / 60);
                        const diffDay = Math.floor(diffHour / 24);
                        const diffWeek = Math.floor(diffDay / 7);
                        const diffMonth = Math.floor(diffDay / 30);
                        const diffYear = Math.floor(diffDay / 365);

                        if (diffSec < 0) {
                            // Future dates
                            const absSec = Math.abs(diffSec);
                            const absMin = Math.floor(absSec / 60);
                            const absHour = Math.floor(absMin / 60);
                            const absDay = Math.floor(absHour / 24);
                            if (absDay > 0) return `in ${absDay} day${absDay > 1 ? 's' : ''}`;
                            if (absHour > 0) return `in ${absHour} hour${absHour > 1 ? 's' : ''}`;
                            if (absMin > 0) return `in ${absMin} minute${absMin > 1 ? 's' : ''}`;
                            return 'in a moment';
                        }
                        if (diffSec < 60) return 'just now';
                        if (diffMin < 60) return `${diffMin} minute${diffMin > 1 ? 's' : ''} ago`;
                        if (diffHour < 24) return `${diffHour} hour${diffHour > 1 ? 's' : ''} ago`;
                        if (diffDay < 7) return `${diffDay} day${diffDay > 1 ? 's' : ''} ago`;
                        if (diffWeek < 4) return `${diffWeek} week${diffWeek > 1 ? 's' : ''} ago`;
                        if (diffMonth < 12) return `${diffMonth} month${diffMonth > 1 ? 's' : ''} ago`;
                        return `${diffYear} year${diffYear > 1 ? 's' : ''} ago`;
                    }
                        // Text
        }],
        uppercase: ['text', ({ str }) => {
            return str.toUpperCase();
        }],
        lowercase: ['text', ({ str }) => {
            return str.toLowerCase();
        }],
        capitalize: ['text', ({ str }) => {
            return str.replace(/\b\w/g, l => l.toUpperCase());
        }],
        trim: ['text', ({ str }) => {
            return str.trim();
        }],
        truncate: ['text', ({ str, rest }) => {
            const l = rest.length ?? 50; const suf = rest.suffix || '...'; return str.length <= l ? str : str.slice(0, l - suf.length) + suf;
        }],
        phone: ['text', ({ str, rest }) => {
            const pf = rest.phoneFormat || 'us';
            const trimmed = str.trim();

            // Check for international format (starts with + or 00)
            const isIntl = trimmed.startsWith('+') || trimmed.startsWith('00');

            if (isIntl) {
                // Handle EU/International numbers
                let normalized = trimmed;
                // Convert 00 prefix to +
                if (normalized.startsWith('00')) {
                    normalized = '+' + normalized.slice(2);
                }
                // Clean up extra spaces (keep single spaces)
                normalized = normalized.replace(/\s+/g, ' ');

                // Check if it's a US number (+1)
                const digits = normalized.replace(/\D/g, '');
                const isUS = digits.startsWith('1') && digits.length === 11;

                if (isUS && (pf === 'us' || pf === 'us-dash' || pf === 'us-dot')) {
                    // Format US number even though it has + prefix
                    const usDigits = digits.slice(1); // Remove country code
                    if (pf === 'us') {
                        return `(${usDigits.slice(0,3)}) ${usDigits.slice(3,6)}-${usDigits.slice(6)}`;
                    }
                    if (pf === 'us-dash') {
                        return `${usDigits.slice(0,3)}-${usDigits.slice(3,6)}-${usDigits.slice(6)}`;
                    }
                    if (pf === 'us-dot') {
                        return `${usDigits.slice(0,3)}.${usDigits.slice(3,6)}.${usDigits.slice(6)}`;
                    }
                }

                // Non-US international number - return normalized EU format
                return normalized;
            }

            // Not international format - process as US number
            const clean = str.replace(/\D/g, '');
            let digits = clean;

            // If 11 digits starting with 1, strip the country code
            if (digits.length === 11 && digits.startsWith('1')) {
                digits = digits.slice(1);
            }

            // Must have exactly 10 digits for US formatting
            if (digits.length !== 10) {
                return str;
            }

            // Format based on requested format
            if (pf === 'us') {
                return `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`;
            }
            if (pf === 'us-dash') {
                return `${digits.slice(0,3)}-${digits.slice(3,6)}-${digits.slice(6)}`;
            }
            if (pf === 'us-dot') {
                return `${digits.slice(0,3)}.${digits.slice(3,6)}.${digits.slice(6)}`;
            }
            if (pf === 'intl') {
                return `+1 ${digits.slice(0,3)} ${digits.slice(3,6)} ${digits.slice(6)}`;
            }

            return str;
        }],
        ssn: ['text', ({ str, rest }) => {
            const clean = str.replace(/\D/g, ''); if (clean.length !== 9) {
                return str;
            } return (rest.mask !== false) ? `***-**-${clean.slice(-4)}` : `${clean.slice(0,3)}-${clean.slice(3,5)}-${clean.slice(5)}`;
        }],
        creditcard: ['text', ({ str, rest }) => {
            const clean = str.replace(/\D/g, ''); if (clean.length < 12) {
                return str;
            } return (rest.mask !== false) ? `****-****-****-${clean.slice(-4)}` : clean.match(/.{1,4}/g)?.join('-') || str;
        }],
    };

    const parseTime = (value, text) => {
        const date = parseDate(value instanceof Date ? value : text);
        if (date) return date;
        const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
        if (!match) return null;
        const [, hour, minute, second = '0'] = match;
        if (+hour > 23 || +minute > 59 || +second > 59) return null;
        return new Date(1970, 0, 1, +hour, +minute, +second);
    };
    const inputParsers = {
        text: (_value, str) => ({ str }),
        number: (_value, str) => ({ num: parseNumber(str) }),
        date: (value, str) => ({ date: parseDate(value instanceof Date ? value : str) }),
        time: (value, str) => ({ date: parseTime(value, str) })
    };
    const fault = (type, message, cause) => ({
        ok: false,
        error: new Error(`FormatX ${type}: ${message}`, { cause })
    });
    const precisionByFormat = { currency: undefined, percent: 0, abbreviated: 1 };
    const resolveOptions = (type, options) => {
        const { locale, decimals, ...rest } = options ?? {};
        const defaultPrecision = Object.hasOwn(precisionByFormat, type) ? precisionByFormat[type] : 2;
        return {
            locale: locale === undefined ? 'en-US' : locale,
            decimals: decimals === undefined ? defaultPrecision : decimals,
            rest: { ...rest, currency: rest.currency === undefined ? 'USD' : rest.currency }
        };
    };
    const formatResult = (type, value, options) => {
        if (!Object.hasOwn(formatters, type)) {
            return fault(type, `choose a supported format: ${Object.keys(formatters).join(', ')}`);
        }
        const opts = options ?? {};
        const { locale, decimals, rest } = resolveOptions(type, opts);
        const [kind, handler] = formatters[type];
        try {
            const converted = convertInput(value, opts.type);
            const str = String(converted);
            const input = inputParsers[kind](converted, str);
            if (Object.values(input).includes(null)) return fault(type, `supply a valid ${kind} value`);
            return { ok: true, value: handler({ str, ...input, locale, decimals, rest, opts }) };
        } catch (cause) {
            return fault(type, `check fx-type, locale, currency and precision (${cause.message})`, cause);
        }
    };

    const reportFault = error => window.dispatchEvent?.(new window.CustomEvent('genx:error', {
        detail: { module: 'fx', error }
    }));

    // Preserve the legacy string API and report its fallback at the boundary.
    const format = (type, value, options) => {
        const result = formatResult(type, value, options);
        if (result.ok) return result.value;
        reportFault(result.error);
        return String(value);
    };

    // Helpers (ultra-concise)
    const findBestDenominator = (dec, tol = 0.01, max = 64) => {
        for (let d = 2; d <= max; d *= 2) {
            const nr = Math.round(dec * d); if (Math.abs(dec - nr/d) < tol) {
                return d;
            } 
        } return 100; 
    };
    const formatCustomDate = (d, pat) => {
        const r = {YYYY:d.getFullYear(),YY:d.getFullYear().toString().slice(-2),MM:(d.getMonth()+1).toString().padStart(2,'0'),M:d.getMonth()+1,DD:d.getDate().toString().padStart(2,'0'),D:d.getDate(),HH:d.getHours().toString().padStart(2,'0'),H:d.getHours(),mm:d.getMinutes().toString().padStart(2,'0'),m:d.getMinutes(),ss:d.getSeconds().toString().padStart(2,'0'),s:d.getSeconds()}; let res = pat; for (const [k,v] of Object.entries(r)) {
            res = res.replace(new RegExp(k,'g'), ''+v);
        } return res; 
    };

    // Retain the last successful application so DOM output can be distinguished
    // from a caller editing the raw attribute or the displayed value.
    const applied = new WeakMap();
    const readDisplay = el => ['INPUT', 'TEXTAREA'].includes(el.tagName) ? el.value : el.textContent;
    const writeDisplay = (el, text) => {
        if (['INPUT', 'TEXTAREA'].includes(el.tagName)) el.value = text;
        else el.textContent = text;
    };
    const sameOptions = (left, right) => Object.keys(left).length === Object.keys(right).length
        && Object.entries(left).every(([key, value]) => Object.hasOwn(right, key) && Object.is(value, right[key]));

    const formatElement = (el, pref = 'fx-', config) => {
        const prefix = pref.slice(0, -1);
        const parsed = config ?? window.genx?.readLoadedConfig?.(el, prefix)
            ?? window.genxCommon?.notation.parseNotation(el, prefix) ?? {};
        const opts = Object.create(null);
        for (const key of Object.keys(parsed)) opts[kebabToCamel(key)] = parsed[key];
        const { format: type, value: declaredValue } = opts;
        if (!type) return;
        delete opts.format;
        delete opts.value;
        delete opts.raw;
        if (typeof opts.decimals === 'string') opts.decimals = Number(opts.decimals);
        if (typeof opts.binary === 'string') opts.binary = opts.binary === 'true';

        const previous = applied.get(el);
        const display = readDisplay(el);
        const rawAttribute = el.getAttribute(`${pref}raw`);
        const authoredRaw = previous?.generatedRaw === rawAttribute ? null : rawAttribute;
        const raw = String(authoredRaw ?? el.getAttribute(`${pref}value`) ?? declaredValue
            ?? (previous?.display === display ? previous.raw : display?.trim() ?? ''));
        if (type !== 'smart' && type !== 'relative' && previous?.type === type && previous.raw === raw
            && previous.display === display && sameOptions(previous.opts, opts)) return;

        const result = type === 'smart'
            ? window.SmartX
                ? { ok: true, value: window.SmartX.format(el, raw) }
                : fault(type, 'load SmartX or choose an explicit fx-format')
            : formatResult(type, raw, opts);
        if (!result.ok) throw result.error;
        const formatted = String(result.value);
        // Controls normalize assigned values. Custom element reactions can also change the display.
        const verifyDisplay = type === 'smart' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
            || el.localName.includes('-') || el.hasAttribute('is')
            || (display !== formatted && el.firstElementChild !== null);
        if (display !== formatted) writeDisplay(el, formatted);
        const generatedRaw = authoredRaw === null ? raw : undefined;
        if (generatedRaw !== undefined && rawAttribute !== generatedRaw) {
            el.setAttribute(`${pref}raw`, generatedRaw);
        }
        applied.set(el, { type, opts, raw, display: verifyDisplay ? readDisplay(el) : formatted, generatedRaw });
    };
    const unformatElement = (el, pref = 'fx-') => {
        const raw = el.getAttribute(`${pref}raw`);
        if (raw === null) return null;
        writeDisplay(el, raw);
        const previous = applied.get(el);
        if (previous) applied.set(el, { generatedRaw: previous.generatedRaw });
        return raw;
    };

    // Elements fmtX formats: the format attribute, or for the default prefix also JSON
    // notation on its own (fx-opts) and class notation (class="fmt-currency-USD-2").
    const formatSelector = pref => (pref === 'fx-'
        ? '[fx-format], [fx-opts], [class^="fmt-"], [class*=" fmt-"]'
        : `[${pref}format]`);
    const applyTargets = (targets, pref) => {
        const errors = [];
        for (const target of targets) {
            try { formatElement(target, pref); } catch (error) { errors.push(error); }
        }
        if (errors.length) throw new AggregateError(errors, 'FormatX could not format every target');
    };
    const collectTargets = (root, selector, targets) => {
        if (root.matches?.(selector)) targets.add(root);
        root.querySelectorAll?.(selector).forEach(target => targets.add(target));
    };
    const scanElements = (root = document, pref = 'fx-') => {
        const targets = new Set();
        collectTargets(root, formatSelector(pref), targets);
        applyTargets(targets, pref);
    };

    const createObserver = (pref, observeInsertions, apply) => {
        const selector = formatSelector(pref);
        const onMutations = mutations => {
            const targets = new Set();
            for (const mutation of mutations) {
                if (mutation.type === 'attributes') {
                    const { target, attributeName } = mutation;
                    if (attributeName === `${pref}raw`
                        && applied.get(target)?.generatedRaw === target.getAttribute(attributeName)) continue;
                    if ((attributeName?.startsWith(pref) || attributeName === 'class')
                        && target.matches(selector)) targets.add(target);
                }
                if (mutation.type === 'childList' && observeInsertions) {
                    for (const node of mutation.addedNodes) {
                        if (node.nodeType !== 1) continue;
                        if (node.matches(selector)) targets.add(node);
                        node.querySelectorAll(selector).forEach(target => targets.add(target));
                    }
                }
            }
            for (const target of targets) apply(target);
        };
        if (window.domxBridge) {
            return window.domxBridge.subscribe('fmtx', onMutations, {
                attributeFilter: [pref, 'class'],
                childList: observeInsertions
            });
        }
        const observer = new MutationObserver(onMutations);
        observer.observe(document.body, { childList: observeInsertions, subtree: true, attributes: true });
        return () => observer.disconnect();
    };

    const initFormatX = cfg => {
        const {
            pref = 'fx-', auto = true, obs = true, observeInsertions = true, scanOnInit = true
        } = cfg ?? {};
        let unsubscribe;
        let destroyed = false;
        const scanTargets = roots => {
            const targets = new Set();
            const selector = formatSelector(pref);
            for (const root of roots) collectTargets(root, selector, targets);
            applyTargets(targets, pref);
        };
        const pendingReads = new WeakMap();
        const applyObserved = element => {
            pendingReads.delete(element);
            try {
                const genx = window.genx;
                const prefix = pref.slice(0, -1);
                const loadedConfig = genx?.readConfigIfReady?.(element, prefix);
                if (loadedConfig != null || !genx?.readConfig) {
                    formatElement(element, pref, loadedConfig);
                    return;
                }

                const pending = genx.readConfig(element, prefix);
                pendingReads.set(element, pending);
                pending.then(config => {
                    if (!destroyed && pendingReads.get(element) === pending) {
                        pendingReads.delete(element);
                        formatElement(element, pref, config);
                    }
                }).catch(reportFault);
            } catch (error) {
                reportFault(error);
            }
        };
        const ready = () => {
            if (scanOnInit) {
                try { scanElements(document, pref); } catch (error) { reportFault(error); }
            }
            if (obs) unsubscribe = createObserver(pref, observeInsertions, applyObserved);
        };
        if (auto && document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', ready, { once: true });
        } else if (auto) {
            ready();
        }
        return {
            format,
            formatResult,
            formatElement: element => {
                try {
                    formatElement(element, pref);
                } catch (error) {
                    const raw = element.getAttribute(`${pref}raw`);
                    if (raw !== null) writeDisplay(element, raw);
                    console.warn(error.message);
                    reportFault(error);
                }
            },
            unformatElement: element => unformatElement(element, pref),
            scan: root => scanElements(root, pref),
            scanTargets,
            destroy: () => {
                destroyed = true;
                document.removeEventListener('DOMContentLoaded', ready);
                unsubscribe?.();
            }
        };
    };

    // Factory export for bootloader integration
    window.fxXFactory = {
        init: (config = {}) => initFormatX({pref:'fx-', auto:true, obs:true, ...config}),
        format,
        formatResult
    };

    // Legacy global for standalone use (when not using bootloader)
    if (!window.genx) {
        window.FormatX = initFormatX({pref:'fx-',auto:true,obs:true});
    }

    // Export
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { initFormatX, format, formatResult };
    }
})();