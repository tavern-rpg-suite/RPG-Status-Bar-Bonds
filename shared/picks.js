// Custom rounded dropdown popover (.rpgsb-pick) and styled number steppers (.rpgsb-numwrap)
// for RPG-Status-Bar-Bonds controls. Preserves native <select> & <input type="number"> state and events.
const SEL_SCOPE = '.rpg-status-settings select:not([multiple]):not([size]), .rpg-inline-container select:not([multiple]):not([size]), .tbe-modal select:not([multiple]):not([size]), .rbd-birth-ov select:not([multiple]):not([size])';
const SCOPE_ROOT = '.rpg-status-settings, .rpg-inline-container, .tbe-modal, .rbd-birth-ov';

const pickState = { open: null, installed: false };

export function pickClose(focusBack = true) {
    const o = pickState.open;
    if (!o) return;
    pickState.open = null;
    if (o.sel) delete o.sel.dataset.rpgsbOpen;
    document.removeEventListener('pointerdown', o.onDoc, true);
    document.removeEventListener('keydown', o.onKey, true);
    window.removeEventListener('resize', o.onScroll, true);
    document.removeEventListener('scroll', o.onScroll, true);
    o.pop.classList.add('closing');
    setTimeout(() => o.pop.remove(), 140);
    if (focusBack && o.sel && o.sel.isConnected) {
        try { o.sel.focus({ preventScroll: true }); } catch (e) { /* gone */ }
    }
}

export function pickOpenFor(sel) {
    pickClose(false);
    if (!sel || sel.disabled || !sel.isConnected) return;
    const isPaper = !!(sel.closest && sel.closest('.tbe-modal, .rbd-birth-ov'));
    const pop = document.createElement('div');
    pop.className = 'rpgsb-pick' + (isPaper ? ' paper' : '');
    pop.setAttribute('role', 'listbox');
    const lbl = sel.getAttribute('aria-label');
    if (lbl) pop.setAttribute('aria-label', lbl);

    const items = [];
    const addOpt = (opt, inGroup) => {
        const b = document.createElement('div');
        b.className = 'rpgsb-pick-opt' + (inGroup ? ' in' : '') + (opt.selected ? ' sel' : '') + (opt.disabled ? ' off' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', opt.selected ? 'true' : 'false');
        b.textContent = opt.textContent;
        if (opt.title) b.title = opt.title;
        b.dataset.i = String(opt.index);
        pop.appendChild(b);
        if (!opt.disabled) items.push(b);
    };

    [...sel.children].forEach(ch => {
        if (ch.tagName === 'OPTGROUP') {
            const h = document.createElement('div');
            h.className = 'rpgsb-pick-group';
            h.textContent = ch.label || '';
            pop.appendChild(h);
            [...ch.children].forEach(o => {
                if (o.tagName === 'OPTION') addOpt(o, true);
            });
        } else if (ch.tagName === 'OPTION') {
            addOpt(ch, false);
        }
    });

    if (!items.length) return;
    sel.dataset.rpgsbOpen = '1';
    document.body.appendChild(pop);

    const place = () => {
        const r = sel.getBoundingClientRect();
        const vh = window.innerHeight, vw = window.innerWidth;
        const w = Math.min(Math.max(r.width, 130), 420, vw - 16);
        pop.style.width = w + 'px';
        pop.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
        const below = vh - r.bottom - 8, above = r.top - 8;
        const up = below < 200 && above > below;
        const room = Math.max(110, Math.min(320, up ? above : below));
        pop.style.maxHeight = room + 'px';
        pop.classList.toggle('up', up);
        pop.style.top = up ? '' : (r.bottom + 4) + 'px';
        pop.style.bottom = up ? (vh - r.top + 4) + 'px' : '';
    };
    place();

    let cur = Math.max(0, items.findIndex(b => b.classList.contains('sel')));
    const mark = i => {
        items.forEach(b => b.classList.remove('hot'));
        cur = Math.max(0, Math.min(items.length - 1, i));
        items[cur].classList.add('hot');
        items[cur].scrollIntoView({ block: 'nearest' });
    };
    mark(cur);

    const choose = b => {
        const i = Number(b.dataset.i);
        pickClose();
        if (!Number.isFinite(i) || !sel.isConnected) return;
        if (sel.selectedIndex !== i) {
            sel.selectedIndex = i;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
    };

    pop.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    pop.addEventListener('click', e => {
        e.stopPropagation();
        const b = e.target.closest('.rpgsb-pick-opt');
        if (b && !b.classList.contains('off')) choose(b);
    });
    pop.addEventListener('pointermove', e => {
        const b = e.target.closest('.rpgsb-pick-opt');
        const i = items.indexOf(b);
        if (i >= 0 && i !== cur) mark(i);
    });

    const onDoc = e => { if (!pop.contains(e.target) && e.target !== sel) pickClose(false); };
    const onKey = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pickClose(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); mark(cur + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); mark(cur - 1); }
        else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); mark(0); }
        else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); mark(items.length - 1); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); choose(items[cur]); }
        else if (e.key === 'Tab') pickClose(false);
    };
    const onScroll = e => { if (e && e.target && pop.contains(e.target)) return; pickClose(false); };

    document.addEventListener('pointerdown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScroll, true);
    document.addEventListener('scroll', onScroll, true);
    pickState.open = { sel, pop, onDoc, onKey, onScroll };
}

export function installSbbPicks() {
    if (pickState.installed) return;
    pickState.installed = true;

    document.addEventListener('pointerdown', e => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        const sel = e.target && e.target.closest ? e.target.closest(SEL_SCOPE) : null;
        if (!sel || sel.disabled) return;
        e.preventDefault();
        if (pickState.open && pickState.open.sel === sel) { pickClose(); return; }
        try { sel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        pickOpenFor(sel);
    }, true);

    document.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        const sel = e.target && e.target.closest ? e.target.closest(SEL_SCOPE) : null;
        if (sel && !(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) e.preventDefault();
    }, true);

    document.addEventListener('keydown', e => {
        if (pickState.open) return;
        if (!['ArrowDown', 'ArrowUp', ' ', 'Enter'].includes(e.key)) return;
        const sel = document.activeElement;
        if (!sel || sel.tagName !== 'SELECT' || sel.multiple || sel.size > 1 || sel.disabled) return;
        if (!sel.closest || !sel.closest(SCOPE_ROOT)) return;
        e.preventDefault();
        e.stopPropagation();
        pickOpenFor(sel);
    }, true);
}

function stepNumberInput(input, dir) {
    if (!input || input.disabled || input.readOnly || !input.isConnected) return false;
    const rawStep = input.getAttribute('step');
    const step = (rawStep && rawStep !== 'any' && Number.isFinite(Number(rawStep)) && Number(rawStep) > 0) ? Number(rawStep) : 1;
    const dec = (String(step).split('.')[1] || '').length;
    const minAttr = input.getAttribute('min');
    const maxAttr = input.getAttribute('max');
    const min = (minAttr !== null && minAttr !== '' && Number.isFinite(Number(minAttr))) ? Number(minAttr) : -Infinity;
    const max = (maxAttr !== null && maxAttr !== '' && Number.isFinite(Number(maxAttr))) ? Number(maxAttr) : Infinity;
    const cur = Number.isFinite(Number(input.value)) && input.value !== '' ? Number(input.value) : (Number.isFinite(min) ? min : 0);
    let next = cur + dir * step;
    if (dec > 0) next = Number(next.toFixed(dec));
    next = Math.max(min, Math.min(max, next));
    if (dec > 0) next = Number(next.toFixed(dec));
    const nextStr = String(next);
    if (nextStr === input.value) return true;
    input.value = nextStr;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}

export function enhanceNumberInputs(root) {
    if (!root || !root.querySelectorAll) return;
    const chevron = (rot) => `<svg viewBox="0 0 10 6" width="8" height="5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"${rot ? ' style="transform:rotate(180deg)"' : ''}><path d="M1 4.5L5 1.5L9 4.5"/></svg>`;
    root.querySelectorAll('input[type="number"]').forEach(inp => {
        if (inp.closest('.rpgsb-numwrap')) return;
        const wrap = document.createElement('span');
        wrap.className = 'rpgsb-numwrap';
        inp.parentNode.insertBefore(wrap, inp);
        wrap.appendChild(inp);

        const spin = document.createElement('span');
        spin.className = 'rpgsb-spinners';
        spin.setAttribute('aria-hidden', 'true');
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'rpgsb-spin-btn rpgsb-spin-up';
        up.tabIndex = -1;
        up.innerHTML = chevron(false);
        const dn = document.createElement('button');
        dn.type = 'button';
        dn.className = 'rpgsb-spin-btn rpgsb-spin-down';
        dn.tabIndex = -1;
        dn.innerHTML = chevron(true);
        spin.append(up, dn);
        wrap.appendChild(spin);

        const wireBtn = (btn, dir) => {
            let tmo = null, itv = null;
            const stop = () => {
                clearTimeout(tmo);
                clearInterval(itv);
                tmo = null;
                itv = null;
                window.removeEventListener('blur', stop);
            };
            btn.addEventListener('pointerdown', e => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                if (inp.disabled || inp.readOnly || !inp.isConnected) return;
                try { inp.focus({ preventScroll: true }); } catch (_) { /* ok */ }
                stepNumberInput(inp, dir);
                window.addEventListener('blur', stop);
                tmo = setTimeout(() => {
                    itv = setInterval(() => {
                        if (!stepNumberInput(inp, dir)) stop();
                    }, 75);
                }, 360);
            });
            btn.addEventListener('click', e => { e.stopPropagation(); });
            btn.addEventListener('pointerup', stop);
            btn.addEventListener('pointerleave', stop);
            btn.addEventListener('pointercancel', stop);
        };
        wireBtn(up, 1);
        wireBtn(dn, -1);
    });
}
