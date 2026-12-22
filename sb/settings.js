import { getContext } from '../../../../extensions.js';
import { langOptionsHtml } from '../locales/i18n.js';
import { engines } from '../shared/engines.js';
import { enhanceNumberInputs } from '../shared/picks.js';
import {
    MY_PRESETS_MAX, SET_OPT, NEW_SET_OPT, LINK_KEYS, settings, sbState,
    escapeHtml, t, colorOptions, statPresets, cleanStats, myPresets, myPresetById,
    myPresetStats, cleanSetName, newProfile, makeDefaultProfile, loadSettings, saveSettings,
    profileKey, getProfile, resetCharacter, linkedValue, refreshLinkedStats, getActiveCharacters,
} from './state.js';
import { generateStatsForCharacter, borrowedFrom } from './api.js';
import {
    findStatusContainer, renderInlineStatus, renderUnread,
    newestCharMessageId, processCharacterStatus, updateContextInjection,
} from './render.js';

// === IMPORT / EXPORT (per character; file carries the full profile) ===
export function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportCurrentProfile() {
    const name = sbState.currentlyEditingChar || "Character";
    const profile = getProfile(name);
    const safe = String(name).replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, '_') || 'character';
    // one file for the whole character: the status as before, and the relationship and the body when they are on
    const out = { type: 'rpg_status_profile', version: 2, character: name, profile: JSON.parse(JSON.stringify(profile)) };
    try { const b = engines.tbe.exportNpc(name); if (b) out.bonds = b; } catch (e) { /* no Bonds page */ }
    try { const b = engines.body.exportChar(name); if (b) out.body = b; } catch (e) { /* the tab is off */ }
    downloadJson(out, `rpg_character_${safe}.json`);
    toastr.success(t('toast_exported', { char: escapeHtml(name) }));
}

export function importProfile() {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json';
    fileInput.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onerror = () => { console.error('[RPG Status Bar] import read failed', reader.error); toastr.error(t('toast_import_err')); };
        const sanitizeImportedStats = (arr) => {
            const colors = colorOptions();
            return (Array.isArray(arr) ? arr : []).filter(x => x && typeof x === 'object').slice(0, 20).map(x => {
                const val = Number(x.value);
                const o = {
                    name: String(x.name || '').slice(0, 40),
                    desc: String(x.desc || '').slice(0, 300),
                    color: Object.prototype.hasOwnProperty.call(colors, x.color) ? x.color : 'blue',
                    value: Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : 100,
                    dynamicColor: !!x.dynamicColor,
                };
                if (x.link && LINK_KEYS.includes(String(x.link))) o.link = String(x.link);
                return o;
            });
        };
        const sanitizeImportedProfile = (prof) => ({
            msgCount: Math.max(0, parseInt(prof.msgCount, 10) || 0),
            stats: sanitizeImportedStats(prof.stats),
            summary: String(prof.summary || '').slice(0, 400),
        });
        const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
        reader.onload = (event) => {
            try {
                const data = JSON.parse(event.target.result);

                // single-character file (our export) → apply onto the selected character
                if (data && data.profile && Array.isArray(data.profile.stats)) {
                    const target = sbState.currentlyEditingChar || data.character || "Character";
                    const pKey = profileKey(target);
                    if (!FORBIDDEN.has(target) && !FORBIDDEN.has(pKey)) {
                        settings.profiles[pKey] = sanitizeImportedProfile(data.profile);
                    }
                    saveSettings();
                    renderDynamicStats();
                    updateContextInjection();
                    // a version 2 file also carries the relationship and the body
                    const parts = [t('part_status')];
                    try { if (data.bonds && engines.tbe.importNpc(target, data.bonds)) parts.push(t('part_bonds')); } catch (e) { console.warn('[RPG Suite] relationship import', e); }
                    try { if (data.body && engines.body.importChar(target, data.body)) parts.push(t('part_body')); } catch (e) { console.warn('[RPG Suite] body import', e); }
                    toastr.success(parts.length > 1 ? t('toast_imported_parts', { char: escapeHtml(target), parts: parts.join(', ') }) : t('toast_imported', { char: escapeHtml(target) }));
                    return;
                }

                // a map of {name: profile} → merge all (backward/forward compatible)
                if (data && typeof data === 'object' && !Array.isArray(data)) {
                    let n = 0;
                    for (const [name, prof] of Object.entries(data)) {
                        if (FORBIDDEN.has(name)) continue;
                        if (prof && Array.isArray(prof.stats)) { settings.profiles[name] = sanitizeImportedProfile(prof); n++; }
                    }
                    if (n > 0) {
                        saveSettings();
                        renderDynamicStats();
                        updateContextInjection();
                        toastr.success(t('toast_imported_all', { n }));
                        return;
                    }
                }

                toastr.error(t('toast_import_bad'));
            } catch (err) {
                console.error(err);
                toastr.error(t('toast_import_err'));
            }
        };
        reader.readAsText(file);
    };
    fileInput.click();
}

// === SETTINGS UI ===
export function buildSettingsHtml() {
    // MERGED: no drawer of its own any more — this is the content of the "Status" tab.
    // Open groups in frames, an emoji each, as RPG Map and Character Lens have them.
    const sub = (title, body) => `<div class="rpg-sub"><div class="rpg-subhead">${title}</div>${body}</div>`;
    return `
            <div class="rpg-top">
                <label class="checkbox_label"><input type="checkbox" id="rpg-enabled"> ${t('ui_enable')}</label>
                <select id="rpg-language" class="text_pole" title="${escapeHtml(t('ui_language'))}" aria-label="${escapeHtml(t('ui_language'))}">
                    ${langOptionsHtml(settings.language)}
                </select>
            </div>
            ${sub(t('ui_api'), `
                <input type="text" id="rpg-base-url" class="text_pole" placeholder="${t('ui_url')}" aria-label="${escapeHtml(t('ui_url'))}">
                <input type="password" id="rpg-api-key" class="text_pole" placeholder="${t('ui_key')}" aria-label="${escapeHtml(t('ui_key'))}">
                <input type="text" id="rpg-model" class="text_pole" placeholder="${t('ui_model')}" aria-label="${escapeHtml(t('ui_model'))}">
                <div class="rpg-srow"><label for="rpg-temperature">${t('ui_temp').replace(/:\s*$/, '')}</label><input type="range" id="rpg-temperature" min="0" max="2" step="0.1"><span id="rpg-temp-val" style="min-width: 30px; text-align: right;"></span></div>`)}
            ${sub(t('ui_gen'), `
                <label class="checkbox_label" title="${t('ui_inject_title')}"><input type="checkbox" id="rpg-inject-context"> <span>${t('ui_inject')}</span></label>
                <label class="checkbox_label" title="${t('ui_influence_title')}"><input type="checkbox" id="rpg-influence"> <span>${t('ui_influence')}</span></label>
                <label class="checkbox_label"><input type="checkbox" id="rpg-scene-only"> <span>${t('ui_scene_only')}</span></label>
                <div class="rpg-srow rpg-in"><label for="rpg-scene-n">${t('ui_scene_n')}</label><input type="number" id="rpg-scene-n" class="text_pole" min="2" max="40"></div>
                <label class="checkbox_label" title="${t('ui_per_chat_title')}"><input type="checkbox" id="rpg-per-chat"> <span>${t('ui_per_chat')}</span></label>
                <div class="rpg-srow"><label for="rpg-freq">${t('ui_update_every').replace(/:\s*$/, '')}, ${t('ui_messages')}</label><input type="number" id="rpg-freq" class="text_pole" min="1" max="15"></div>
                <div class="rpg-srow" title="${t('ui_inject_depth_title')}"><label for="rpg-inject-depth">${t('ui_inject_depth').replace(/:\s*$/, '')}</label><input type="number" id="rpg-inject-depth" class="text_pole" min="0" max="100"></div>
                <label class="checkbox_label"><input type="checkbox" id="rpg-inchat"> <span>${t('ui_inchat')}</span></label>`)}
            ${sub(t('ui_stat_config'), `<div id="rpg-dynamic-stats-container"></div>`)}
`;
}

export function renderDynamicStats() {
    let activeChars = getActiveCharacters().map(c => c.name);
    if (activeChars.length === 0) activeChars = ["Character"];
    if (!sbState.currentlyEditingChar || !activeChars.includes(sbState.currentlyEditingChar)) {
        sbState.currentlyEditingChar = activeChars[0];
    }

    const editSet = myPresetById(sbState.editingSet);
    if (!editSet) sbState.editingSet = '';
    let html = `<div class="flex-container alignitemscenter flexgap5 margin-b-10">
        <label>${t('ui_edit_for')}</label>
        <select id="rpg-char-select" class="text_pole flex1">`;
    activeChars.forEach(name => {
        html += `<option value="${escapeHtml(name)}" ${!editSet && name === sbState.currentlyEditingChar ? 'selected' : ''}>${escapeHtml(name)}</option>`;
    });
    // ⭐ the user's own sets are edited right here, like a character
    if (myPresets().length) {
        html += `<optgroup label="${escapeHtml(t('ui_mine_group'))}">${myPresets().map(m => `<option value="${escapeHtml(SET_OPT + m.id)}" ${editSet && m.id === editSet.id ? 'selected' : ''}>${escapeHtml(t('ui_mine_set_opt', { name: m.name }))}</option>`).join('')}</optgroup>`;
    }
    html += `</select></div>`;

    if (editSet) {
        // a set is open: its name and a delete, no character tools
        html += `<div class="rpg-mine-row">
            <input type="text" class="text_pole" id="rpg-mine-name" maxlength="40" value="${escapeHtml(editSet.name)}" placeholder="${escapeHtml(t('ui_mine_name_ph'))}">
            <button type="button" class="rpg-tool rpg-mine-icon danger" id="rpg-mine-forget" title="${escapeHtml(t('ui_mine_forget'))}"><i class="fa-solid fa-trash"></i></button>
        </div>
        <div class="rpg-hint rpg-mine-editing">${t('ui_mine_editing')}</div>`;
    } else {

        // the character's file (status, relationship, body) and a reset: one row of small buttons
        html += `<div class="rpg-tools">
            <button type="button" class="rpg-tool" id="rpg-export-profile" title="${escapeHtml(t('ui_export_all_title'))}"><i class="fa-solid fa-file-export"></i> ${t('ui_export_short')}</button>
            <button type="button" class="rpg-tool" id="rpg-import-profile" title="${escapeHtml(t('ui_import_all_title'))}"><i class="fa-solid fa-file-import"></i> ${t('ui_import_short')}</button>
            <button type="button" class="rpg-tool danger" id="rpg-reset-char" title="${escapeHtml(t('ui_reset'))}"><i class="fa-solid fa-rotate-left"></i> ${t('ui_reset_short')}</button>
        </div>`;

        // the two designers side by side; an RP card (a world, not one person) gets the world one lit up
        let worldCard = false;
        try { worldCard = engines.body.isWorldName(sbState.currentlyEditingChar); } catch (e) { worldCard = false; }
        html += `<div class="rpg-tools rpg-tools-ai">
            <button type="button" class="rpg-tool ai" id="rpg-ai-generate" title="${escapeHtml(t('ui_ai_generate'))}">✨ ${t('ui_ai_short')}</button>
            <button type="button" class="rpg-tool world${worldCard ? ' rpg-suggest' : ''}" id="rpg-ai-generate-world" title="${escapeHtml(t('ui_ai_world'))}">🌍 ${t('ui_ai_world_short')}</button>
        </div>`;
        if (worldCard) html += `<div class="rpg-hint">${t('ui_ai_world_hint')}</div>`;
    }
    html += `<div class="rpg-presets rpg-presets-main">
        <div class="rpg-preset-btn" data-preset="standard" title="${escapeHtml(t('preset_standard_title'))}">${t('preset_standard')}</div>
        <div class="rpg-preset-btn" data-preset="fantasy">${t('preset_fantasy')}</div>
        <div class="rpg-preset-btn" data-preset="survival">${t('preset_survival')}</div>
        <div class="rpg-preset-btn" data-preset="romance">${t('preset_romance')}</div>
    </div>
    ${editSet ? '' : `<div class="rpg-mine-row">
        ${myPresets().length ? `<select class="text_pole" id="rpg-mine-pick" title="${escapeHtml(t('ui_mine_apply_title'))}"><option value="">${escapeHtml(t('ui_mine_apply'))}</option>${myPresets().filter(m => myPresetStats(m.id)).map(m => `<option value="${escapeHtml(m.id)}" title="${escapeHtml(m.stats.map(x => x.name).join(', '))}">⭐ ${escapeHtml(m.name)}</option>`).join('')}</select>` : ''}
        <button type="button" class="rpg-tool rpg-mine-save${myPresets().length ? ' rpg-mine-icon' : ''}" id="rpg-mine-new" title="${escapeHtml(t('ui_mine_new_title'))}">${myPresets().length ? '<i class="fa-solid fa-plus"></i>' : t('ui_mine_new')}</button>
    </div>`}
    ${myPresets().length ? `<div class="rpg-mine-default" title="${escapeHtml(t('ui_mine_auto_title'))}">
        <label class="checkbox_label"><input type="checkbox" id="rpg-mine-auto" ${settings.myPresetAuto ? 'checked' : ''}> <span>${t('ui_mine_auto')}</span></label>
        <select class="text_pole" id="rpg-mine-default" ${settings.myPresetAuto ? '' : 'disabled'}>${myPresets().map(m => `<option value="${escapeHtml(m.id)}" ${m.id === settings.myPresetDefault ? 'selected' : ''}>⭐ ${escapeHtml(m.name)}</option>`).join('')}</select></div>` : ''}
    <div class="rpg-hint">${t('ui_world_presets')}</div>
    <div class="rpg-presets">
        <div class="rpg-preset-btn" data-preset="academy">${t('preset_academy')}</div>
        <div class="rpg-preset-btn" data-preset="vampire">${t('preset_vampire')}</div>
        <div class="rpg-preset-btn" data-preset="isekai">${t('preset_isekai')}</div>
    </div>`;
    html += `<div id="rpg-stats-setup-list">`;

    // the stat list below edits the open set itself, or the character
    const profile = editSet || getProfile(sbState.currentlyEditingChar);
    const target = editSet ? editSet.name : sbState.currentlyEditingChar;

    profile.stats.forEach((stat, i) => {
        let colorOptionsHtml = "";
        for (const [key, name] of Object.entries(colorOptions())) {
            colorOptionsHtml += `<option value="${key}" ${stat.color === key ? 'selected' : ''}>${name}</option>`;
        }

        html += `
            <div class="rpg-settings-stat-block">
                <i class="fa-solid fa-trash rpg-delete-stat-btn" data-id="${i}" title="${t('ui_delete')}"></i>
                <input type="text" class="text_pole rpg-stat-name" data-id="${i}" value="${escapeHtml(stat.name)}" placeholder="${t('ui_stat_name_ph')}" style="width: 80%; margin-bottom: 5px;">
                <select class="text_pole rpg-stat-color" data-id="${i}" style="width: 100%; margin-bottom: 5px;">${colorOptionsHtml}</select>
                <textarea class="text_pole rpg-stat-desc" data-id="${i}" rows="2" placeholder="${t('ui_stat_desc_ph')}" style="width: 100%;">${escapeHtml(stat.desc)}</textarea>
                <label class="checkbox_label rpg-dyncolor-label" title="${t('ui_color_by_value_title')}">
                    <input type="checkbox" class="rpg-stat-dyncolor" data-id="${i}" ${stat.dynamicColor ? 'checked' : ''}>
                    <span>${t('ui_color_by_value')}</span>
                </label>
                <div class="flex-container alignitemscenter flexgap5" title="${t('ui_link_title')}">
                    <label style="font-size:0.85em;">${t('ui_link_label')}</label>
                    <select class="text_pole rpg-stat-link" data-id="${i}" style="flex:1;">
                        <option value="" ${!stat.link ? 'selected' : ''}>${t('link_none')}</option>
                        ${LINK_KEYS.map(k => `<option value="${k}" ${stat.link === k ? 'selected' : ''}>${t('link_' + k)}</option>`).join('')}
                    </select>
                </div>
            </div>
        `;
    });

    html += `</div><div class="rpg-add-stat-btn" id="rpg-add-stat"><i class="fa-solid fa-plus"></i> ${t('ui_add_stat')}</div>`;
    $('#rpg-dynamic-stats-container').html(html);

    $('#rpg-char-select').on('change', function () {
        const v = String($(this).val() || '');
        if (v.startsWith(SET_OPT)) { sbState.editingSet = v.slice(SET_OPT.length); renderDynamicStats(); return; }
        sbState.editingSet = '';
        sbState.currentlyEditingChar = v;
        renderDynamicStats();
    });

    $('#rpg-export-profile').on('click', exportCurrentProfile);
    $('#rpg-import-profile').on('click', importProfile);
    $('#rpg-reset-char').on('click', () => {
        if (confirm(t('confirm_reset', { char: sbState.currentlyEditingChar }))) resetCharacter(sbState.currentlyEditingChar);
    });
    $('#rpg-ai-generate').on('click', () => {
        if (confirm(t('confirm_ai_generate', { char: sbState.currentlyEditingChar }))) generateStatsForCharacter(sbState.currentlyEditingChar);
    });
    $('#rpg-ai-generate-world').on('click', () => {
        if (confirm(t('confirm_ai_world', { char: sbState.currentlyEditingChar }))) generateStatsForCharacter(sbState.currentlyEditingChar, { world: true });
    });

    $('#rpg-add-stat').on('click', () => {
        profile.stats.push({ name: t('new_stat_name'), desc: t('new_stat_desc'), color: "blue", value: 100, dynamicColor: false });
        saveSettings(); renderDynamicStats();
    });

    $('.rpg-delete-stat-btn').on('click', function () {
        profile.stats.splice($(this).data('id'), 1);
        saveSettings(); renderDynamicStats();
    });

    $('.rpg-stat-name').on('input', function () { profile.stats[$(this).data('id')].name = $(this).val(); saveSettings(); });
    $('.rpg-stat-desc').on('input', function () { profile.stats[$(this).data('id')].desc = $(this).val(); saveSettings(); });
    $('.rpg-stat-color').on('change', function () { profile.stats[$(this).data('id')].color = $(this).val(); saveSettings(); });
    $('.rpg-stat-dyncolor').on('change', function () { profile.stats[$(this).data('id')].dynamicColor = this.checked; saveSettings(); });
    $('.rpg-stat-link').on('change', function () {
        const st = profile.stats[$(this).data('id')];
        st.link = $(this).val() || '';
        if (st.link) {
            const nv = linkedValue(st.link);
            if (nv !== null) st.value = nv; else toastr.info(t('link_missing'));
        }
        saveSettings(); updateContextInjection();
    });

    // ⭐ a new set from this character's stats: made at once, opened in the editor, its name ready to type
    $('#rpg-mine-new').on('click', () => {
        const list = myPresets();
        if (list.length >= MY_PRESETS_MAX) { toastr.warning(t('toast_mine_full', { n: MY_PRESETS_MAX })); return; }
        let n = list.length + 1, name;
        do { name = t('ui_mine_new_name', { n: n++ }); } while (list.some(m => m.name.toLowerCase() === name.toLowerCase()));
        const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const st = cleanStats(profile.stats).filter(x => x.name.trim());
        settings.myPresets = list.concat([{ id, name, stats: st.length ? st : makeDefaultProfile().stats }]);
        if (!list.length) { settings.myPresetDefault = id; settings.myPresetAuto = true; }   // the first set: new characters start with it
        sbState.editingSet = id;
        saveSettings(); renderDynamicStats();
        $('#rpg-mine-name').trigger('focus').trigger('select');
    });
    // the open set: renamed as you type (kept if left empty)
    $('#rpg-mine-name').on('input', function () {
        if (!editSet) return;
        const nm = cleanSetName(this.value);
        if (!nm) return;
        editSet.name = nm; saveSettings();
        $('#rpg-char-select option:selected').text(t('ui_mine_set_opt', { name: nm }));
        $(`#rpg-mine-default option[value="${CSS.escape(editSet.id)}"]`).text('⭐ ' + nm);
    }).on('change', function () { if (!cleanSetName(this.value) && editSet) this.value = editSet.name; });
    $('#rpg-mine-forget').on('click', () => {
        if (!editSet || !confirm(t('confirm_mine_forget', { name: editSet.name }))) return;
        settings.myPresets = myPresets().filter(x => x.id !== editSet.id);
        if (settings.myPresetDefault === editSet.id) settings.myPresetDefault = (myPresets()[0] || {}).id || '';
        if (!myPresets().length) settings.myPresetAuto = false;
        sbState.editingSet = '';
        saveSettings(); renderDynamicStats();
    });
    // ⭐ put a set on this character: at once, no question; the toast undoes it
    $('#rpg-mine-pick').on('change', function () {
        const m = myPresetById(this.value), st = m ? myPresetStats(m.id) : null;
        this.value = '';
        if (!st) return;
        const who = sbState.currentlyEditingChar, before = JSON.parse(JSON.stringify(profile.stats));
        profile.stats = st;
        saveSettings(); renderDynamicStats(); updateContextInjection();
        toastr.info(t('toast_mine_applied', { name: escapeHtml(m.name), char: escapeHtml(who) }), '', {
            timeOut: 8000, extendedTimeOut: 4000,
            onclick: () => { profile.stats = before; saveSettings(); renderDynamicStats(); updateContextInjection(); toastr.success(t('toast_mine_undone', { char: escapeHtml(who) })); }
        });
    });
    $('#rpg-mine-auto').on('change', function () { settings.myPresetAuto = this.checked; $('#rpg-mine-default').prop('disabled', !this.checked); saveSettings(); });
    $('#rpg-mine-default').on('change', function () { if (myPresetById(this.value)) { settings.myPresetDefault = this.value; saveSettings(); } });

    $('.rpg-preset-btn').on('click', function () {
        const key = $(this).data('preset');
        const preset = key === 'standard' ? makeDefaultProfile().stats : statPresets()[key];   // ❤️ Standard: Health + Energy
        if (!preset) return;
        if (!confirm(t('confirm_preset', { char: target }))) return;
        profile.stats = JSON.parse(JSON.stringify(preset));
        saveSettings();
        renderDynamicStats();
    });
}

export function mountSettings() {
    // MERGED: the pane is created by the host layer; we only fill and wire it.
    const $pane = $('#rpg-tab-pane-status');
    if (!$pane.length) return;
    $pane.html(buildSettingsHtml());

    $('#rpg-enabled').prop('checked', settings.enabled).on('change', function () {
        settings.enabled = this.checked;
        saveSettings();
        updateContextInjection();
        if (this.checked) restoreStatusesOnLoad();
        if (typeof window.RPGSB_SYNC_ALL === 'function') window.RPGSB_SYNC_ALL();
    });

    $('#rpg-language').val(settings.language).on('change', function () {
        settings.language = $(this).val();
        saveSettings();
        mountSettings();           // re-skin settings in the new language
        restoreStatusesOnLoad();   // re-render inline labels in the new language
        if (typeof window.RPGSB_HOST_LANG_SYNC === 'function') window.RPGSB_HOST_LANG_SYNC();
    });

    $('#rpg-base-url').val(settings.baseUrl).on('input', function () { settings.baseUrl = $(this).val(); saveSettings(); });
    $('#rpg-api-key').val(settings.apiKey).on('input', function () { settings.apiKey = $(this).val(); saveSettings(); });
    $('#rpg-model').val(settings.model).on('input', function () { settings.model = $(this).val(); saveSettings(); });
    $('#rpg-freq').val(settings.updateFrequency).on('change', function () { settings.updateFrequency = Math.max(1, parseInt($(this).val()) || 5); $(this).val(settings.updateFrequency); saveSettings(); });
    $('#rpg-inject-depth').val(settings.injectDepth).on('change', function () { settings.injectDepth = Math.max(0, parseInt($(this).val()) || 0); $(this).val(settings.injectDepth); saveSettings(); updateContextInjection(); });
    // the depth only means something in the chat: at the top of the prompt SillyTavern ignores it
    const depthLock = () => $('#rpg-inject-depth').css('opacity', settings.inChat ? '' : '0.55').attr('title', settings.inChat ? t('ui_inject_depth_title') : t('ui_depth_off'));
    $('#rpg-inchat').prop('checked', !!settings.inChat).on('change', function () { settings.inChat = this.checked; saveSettings(); depthLock(); updateContextInjection(); });
    depthLock();
    $('#rpg-inject-context').prop('checked', settings.injectContext).on('change', function () { settings.injectContext = this.checked; saveSettings(); updateContextInjection(); });
    $('#rpg-influence').prop('checked', settings.influenceReply).on('change', function () { settings.influenceReply = this.checked; saveSettings(); updateContextInjection(); });
    $('#rpg-scene-only').prop('checked', settings.sceneOnly !== false).on('change', function () { settings.sceneOnly = this.checked; saveSettings(); updateContextInjection(); });
    $('#rpg-scene-n').val(settings.sceneReplies || 6).on('change', function () { settings.sceneReplies = Math.max(2, Math.min(40, parseInt(this.value, 10) || 6)); this.value = settings.sceneReplies; saveSettings(); updateContextInjection(); });
    $('#rpg-per-chat').prop('checked', settings.perChatProfiles).on('change', function () {
        settings.perChatProfiles = this.checked;
        saveSettings();
        renderDynamicStats();
        updateContextInjection();
    });

    $('#rpg-temperature').val(settings.temperature).on('input', function () {
        const val = parseFloat($(this).val());
        $('#rpg-temp-val').text(val);
        settings.temperature = val;
        saveSettings();
    });
    $('#rpg-temp-val').text(settings.temperature);

    enhanceNumberInputs($pane[0]);
    renderDynamicStats();
}

/* ============================================================
   STATUS RECONCILIATION
   The status block sits right AFTER .mes_text (as its sibling). SillyTavern rebuilds .mes_text
   itself on swipes, edits, "continue", regex scripts and lazy printing — the block survives those
   now, but full message re-renders can still drop it while the data in msg.extra.rpg_status stays
   intact. A MutationObserver on #chat re-attaches every status a message has in its data but not
   in its DOM, which keeps rendering in sync without depending on any single event.
   ============================================================ */
export function reconcileStatuses() {
    if (!settings.enabled) return;
    const chat = getContext().chat;
    if (!chat || !chat.length) return;
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => {
        const id = parseInt(el.getAttribute('mesid'), 10);
        if (isNaN(id)) return;
        const msg = chat[id];
        const data = msg && msg.extra && msg.extra.rpg_status;
        if (!data || typeof data !== 'object') return;
        Object.keys(data).forEach(charName => {
            const c = findStatusContainer(el, charName);
            const p = c && c.querySelector('.rpg-pane-status');
            const hasStatus = !!(p && (p.getAttribute('data-has') === '1' || p.innerHTML.trim().length > 0));
            if (!hasStatus) renderInlineStatus(id, charName, data[charName]);
        });
    });
    // the newest reply with no reading at all: it offers to be read (once — its pane is then no longer empty)
    const nid = newestCharMessageId(); const nm = chat[nid];
    if (nm && nm.name && !(nm.extra && nm.extra.rpg_status && nm.extra.rpg_status[nm.name])) {
        const el = document.querySelector(`#chat .mes[mesid="${nid}"]`);
        const c0 = el && findStatusContainer(el, nm.name); const pane = c0 && c0.querySelector('.rpg-pane-status');
        if (el && (!pane || !pane.innerHTML.trim())) renderUnread(nid, nm.name);
    }
}
export function scheduleReconcile() { clearTimeout(sbState.reconcileTimer); sbState.reconcileTimer = setTimeout(reconcileStatuses, 150); }

export function observeChat() {
    const chatEl = document.getElementById('chat');
    if (!chatEl) { setTimeout(observeChat, 500); return; }   // ST hasn't built the chat pane yet
    if (sbState.chatObserver) sbState.chatObserver.disconnect();
    // childList only; re-attaching settles on the first pass, so the observer converges
    sbState.chatObserver = new MutationObserver(scheduleReconcile);
    sbState.chatObserver.observe(chatEl, { childList: true, subtree: true });
}

/* Group membership can change without a CHAT_CHANGED, so the stat editor's character list has
   to be rebuilt on group events as well. Rebuild only when the cast actually changed, otherwise
   redrawing would drop focus from a stat field being edited. */
export function refreshCastIfChanged(force) {
    const cast = getActiveCharacters().map(c => c.name).join('\u0001');
    if (!force && cast === sbState.lastCastKey) return;
    sbState.lastCastKey = cast;
    renderDynamicStats();
}

export function restoreStatusesOnLoad() {
    if (!settings.enabled) return;
    const context = getContext();
    if (!context.chat) return;

    context.chat.forEach((msg, idx) => {
        if (msg.extra?.rpg_status) {
            for (const [charName, statsData] of Object.entries(msg.extra.rpg_status)) {
                renderInlineStatus(idx, charName, statsData);
            }
        }
    });
    updateContextInjection();
    scheduleReconcile();   // messages not yet printed are picked up by the observer
}
