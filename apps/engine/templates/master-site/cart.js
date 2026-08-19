(function () {
  'use strict';

  const business = document.body.dataset.business || 'restaurant';
  const storageKey = 'tablr-cart-' + business.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  let returnFocus = null;

  function loadCart() {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '[]');
    } catch {
      return [];
    }
  }

  function saveCart(items) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // Storage can be unavailable in private browsing or embedded previews.
      // The in-page interaction still works for the current render.
    }
    updateBadge(items);
    renderDrawer(items);
  }

  function formatMoney(n) {
    return '$' + Number(n).toFixed(2);
  }

  function cartSubtotal(items) {
    return items.reduce((sum, i) => sum + i.price * i.qty, 0);
  }

  // Menu prices are pre-tax unless the venue says otherwise, so the cart only
  // adds tax when the build supplied a rate the source actually stated.
  const taxMode = document.body.dataset.taxMode || 'unknown';
  const taxRate = (function () {
    const parsed = parseFloat(document.body.dataset.taxRate);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  })();

  function cartTotals(items) {
    const subtotal = cartSubtotal(items);
    if (taxMode === 'exclusive' && taxRate) {
      const tax = Math.round(subtotal * taxRate * 100) / 100;
      return { subtotal: subtotal, tax: tax, total: subtotal + tax };
    }
    // Inclusive pricing already contains the tax; unknown gets no invented one.
    return { subtotal: subtotal, tax: 0, total: subtotal };
  }

  function orderSummary(items) {
    if (!items.length) return '';
    const lines = items.map((item) => {
      const mods = modifierSummary(item.modifiers);
      return (
        item.qty +
        ' × ' +
        item.name +
        (mods ? ' — ' + mods : '') +
        ' (' +
        formatMoney(item.price * item.qty) +
        ')'
      );
    });
    const totals = cartTotals(items);
    let money;
    if (taxMode === 'exclusive' && taxRate) {
      money =
        'Subtotal: ' +
        formatMoney(totals.subtotal) +
        '\nSales tax: ' +
        formatMoney(totals.tax) +
        '\nEstimated total: ' +
        formatMoney(totals.total);
    } else if (taxMode === 'inclusive') {
      money = 'Estimated total (tax included): ' + formatMoney(totals.total);
    } else {
      money = 'Estimated subtotal (before tax): ' + formatMoney(totals.subtotal);
    }
    return (
      'I would like to place this order:\n\n' +
      lines.join('\n') +
      '\n\n' +
      money +
      '\n\nPreferred pickup time: '
    );
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseModifiers(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function modifierSummary(selections) {
    if (!selections || !selections.length) return '';
    return selections.map((s) => s.label).join(', ');
  }

  function lineItemKey(baseId, selections) {
    const modKey = (selections || [])
      .map((s) => s.id + ':' + s.label)
      .sort()
      .join('|');
    return modKey ? baseId + '--' + modKey : baseId;
  }

  function computeUnitPrice(basePrice, selections) {
    let total = parseFloat(basePrice) || 0;
    for (const sel of selections || []) {
      total += parseFloat(sel.price_delta) || 0;
    }
    return total;
  }

  function collectSelectedModifiers(modal) {
    const selections = [];
    modal.querySelectorAll('[data-modifier-group]').forEach((group) => {
      const modId = group.dataset.modifierGroup;
      const modType = group.dataset.modifierType || 'single';
      if (modType === 'multi') {
        group.querySelectorAll('input[type="checkbox"]:checked').forEach((input) => {
          selections.push({
            id: modId,
            label: input.value,
            price_delta: parseFloat(input.dataset.priceDelta) || 0,
          });
        });
      } else {
        const checked = group.querySelector('input[type="radio"]:checked');
        if (checked) {
          selections.push({
            id: modId,
            label: checked.value,
            price_delta: parseFloat(checked.dataset.priceDelta) || 0,
          });
        }
      }
    });
    return selections;
  }

  function renderModalModifiers(modal, modifiers, defaultProtein) {
    const container = modal.querySelector('[data-modal-modifiers]');
    if (!container) return;
    container.innerHTML = '';
    if (!modifiers.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    modifiers.forEach((mod) => {
      const group = document.createElement('fieldset');
      group.className = 'modifier-group';
      group.dataset.modifierGroup = mod.id;
      group.dataset.modifierType = mod.type || 'single';
      const legend = document.createElement('legend');
      legend.textContent = mod.label + (mod.required ? ' *' : '');
      group.appendChild(legend);
      const choices = mod.choices || [];
      let defaultIdx = 0;
      if (mod.type !== 'multi' && mod.required && defaultProtein && mod.id === 'protein') {
        const matchIdx = choices.findIndex((c) => c.label === defaultProtein);
        if (matchIdx >= 0) defaultIdx = matchIdx;
      }
      choices.forEach((choice, idx) => {
        const label = document.createElement('label');
        label.className = 'modifier-choice';
        const input = document.createElement('input');
        input.type = mod.type === 'multi' ? 'checkbox' : 'radio';
        input.name = 'mod-' + mod.id;
        input.value = choice.label;
        input.dataset.priceDelta = String(choice.price_delta || 0);
        if (mod.type !== 'multi' && mod.required && idx === defaultIdx) input.checked = true;
        label.appendChild(input);
        const text = document.createElement('span');
        text.textContent =
          choice.label +
          (choice.price_delta > 0 ? ' (+' + formatMoney(choice.price_delta) + ')' : '');
        label.appendChild(text);
        group.appendChild(label);
      });
      container.appendChild(group);
    });
  }

  function updateBadge(items) {
    const count = items.reduce((n, i) => n + i.qty, 0);
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(count);
      el.hidden = count === 0;
    });
    const totals = cartTotals(items);
    document.querySelectorAll('[data-cart-subtotal]').forEach((el) => {
      el.textContent = formatMoney(totals.subtotal);
    });
    document.querySelectorAll('[data-cart-tax]').forEach((el) => {
      el.textContent = formatMoney(totals.tax);
    });
    document.querySelectorAll('[data-cart-total]').forEach((el) => {
      el.textContent = formatMoney(totals.total);
    });

    const taxRow = document.querySelector('[data-cart-tax-row]');
    const totalRow = document.querySelector('[data-cart-total-row]');
    const subtotalRow = document.querySelector('[data-cart-subtotal-row]');
    const totalLabel = document.querySelector('[data-cart-total-label]');
    if (taxMode === 'exclusive' && taxRate) {
      if (taxRow) taxRow.hidden = false;
      if (totalRow) totalRow.hidden = false;
      if (subtotalRow) subtotalRow.hidden = false;
      if (totalLabel) totalLabel.textContent = 'Total';
    } else if (taxMode === 'inclusive') {
      if (taxRow) taxRow.hidden = true;
      if (totalRow) totalRow.hidden = false;
      if (subtotalRow) subtotalRow.hidden = true;
      if (totalLabel) totalLabel.textContent = 'Total (tax included)';
    } else {
      // Nothing verified about tax: show the subtotal and say so.
      if (taxRow) taxRow.hidden = true;
      if (totalRow) totalRow.hidden = true;
      if (subtotalRow) subtotalRow.hidden = false;
    }
  }

  function renderDrawer(items) {
    const list = document.getElementById('cart-items');
    const empty = document.getElementById('cart-empty');
    const footer = document.getElementById('cart-footer');
    if (!list) return;

    list.innerHTML = '';
    if (!items.length) {
      if (empty) empty.hidden = false;
      if (footer) footer.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (footer) footer.hidden = false;

    items.forEach((item, index) => {
      const mods = modifierSummary(item.modifiers);
      const row = document.createElement('div');
      row.className = 'cart-row';
      row.innerHTML =
        '<div class="cart-row-info">' +
        '<strong>' + escapeHtml(item.name) + '</strong>' +
        (mods ? '<em class="cart-row-mods">' + escapeHtml(mods) + '</em>' : '') +
        '<span>' + formatMoney(item.price) + ' each</span>' +
        '</div>' +
        '<div class="cart-row-actions">' +
        '<button type="button" class="cart-qty-btn" data-action="dec" data-index="' + index + '" aria-label="Decrease quantity">−</button>' +
        '<span class="cart-qty">' + item.qty + '</span>' +
        '<button type="button" class="cart-qty-btn" data-action="inc" data-index="' + index + '" aria-label="Increase quantity">+</button>' +
        '<button type="button" class="cart-remove" data-action="remove" data-index="' + index + '" aria-label="Remove item">×</button>' +
        '</div>';
      list.appendChild(row);
    });
  }

  function addItem(data, selections) {
    const basePrice = parseFloat(data.price) || 0;
    if (!data.name || !basePrice) return;
    const modifiers = selections || [];
    const unitPrice = computeUnitPrice(basePrice, modifiers);
    const lineId = lineItemKey(data.id || data.name, modifiers);
    const displayName = data.name;
    const items = loadCart();
    const existing = items.find((i) => i.id === lineId);
    if (existing) {
      existing.qty += 1;
    } else {
      items.push({
        id: lineId,
        name: displayName,
        price: unitPrice,
        basePrice: basePrice,
        image: data.image || '',
        category: data.category || '',
        modifiers: modifiers,
        qty: 1,
      });
    }
    saveCart(items);
  }

  function rememberFocus() {
    const active = document.activeElement;
    returnFocus = active && typeof active.focus === 'function' ? active : null;
  }

  function restoreFocus() {
    const target = returnFocus;
    returnFocus = null;
    if (target && document.contains(target)) target.focus();
  }

  function revealDialog(overlay, panel, bodyClass) {
    rememberFocus();
    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add(bodyClass);
    window.requestAnimationFrame(() => panel && panel.focus());
  }

  function concealDialog(overlay, bodyClass, shouldRestore = true) {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove(bodyClass);
    if (shouldRestore) restoreFocus();
  }

  function trapDialogFocus(e) {
    if (e.key !== 'Tab') return;
    const overlay = !document.getElementById('menu-modal')?.hidden
      ? document.getElementById('menu-modal')
      : !document.getElementById('cart-drawer')?.hidden
        ? document.getElementById('cart-drawer')
        : null;
    if (!overlay) return;
    const focusable = Array.from(
      overlay.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.hidden && el.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function updateModalPrice(modal) {
    const priceEl = modal.querySelector('[data-modal-price]');
    if (!priceEl) return;
    const base = parseFloat(modal.dataset.itemPrice) || 0;
    if (!base) {
      priceEl.textContent = '';
      return;
    }
    const unit = computeUnitPrice(base, collectSelectedModifiers(modal));
    priceEl.textContent = formatMoney(unit);
  }

  function openModal(data) {
    const modal = document.getElementById('menu-modal');
    if (!modal) return;
    modal.querySelector('[data-modal-name]').textContent = data.name || '';
    modal.querySelector('[data-modal-category]').textContent = data.category || '';
    modal.querySelector('[data-modal-price]').textContent = data.price
      ? formatMoney(parseFloat(data.price))
      : '';
    modal.querySelector('[data-modal-desc]').textContent =
      data.desc || 'Prepared fresh with the same care we bring to every service.';
    const img = modal.querySelector('[data-modal-image]');
    const media = modal.querySelector('.menu-modal-media');
    const panel = modal.querySelector('.menu-modal-panel');
    if (data.image) {
      img.src = data.image;
      img.alt = data.name || '';
      img.hidden = false;
      if (media) media.hidden = false;
      if (panel) panel.classList.remove('menu-modal-panel--no-media');
      img.onerror = function () {
        img.hidden = true;
        if (media) media.hidden = true;
        if (panel) panel.classList.add('menu-modal-panel--no-media');
      };
    } else {
      img.hidden = true;
      img.removeAttribute('src');
      if (media) media.hidden = true;
      if (panel) panel.classList.add('menu-modal-panel--no-media');
    }
    modal.dataset.itemId = data.id || '';
    modal.dataset.itemName = data.name || '';
    modal.dataset.itemPrice = data.price || '';
    modal.dataset.itemImage = data.image || '';
    modal.dataset.itemCategory = data.category || '';
    modal.dataset.itemModifiers = data.modifiersRaw || '';
    modal.dataset.itemDefaultProtein = data.defaultProtein || '';
    renderModalModifiers(modal, parseModifiers(data.modifiersRaw), data.defaultProtein || '');
    const modalAdd = modal.querySelector('[data-action="modal-add"]');
    if (modalAdd) modalAdd.hidden = !(parseFloat(data.price) > 0);
    updateModalPrice(modal);
    const status = modal.querySelector('[data-modal-status]');
    if (status) {
      status.textContent = '';
      status.hidden = true;
    }
    revealDialog(modal, panel, 'modal-open');
  }

  function closeModal(shouldRestore = true) {
    const modal = document.getElementById('menu-modal');
    concealDialog(modal, 'modal-open', shouldRestore);
  }

  function openDrawer() {
    const drawer = document.getElementById('cart-drawer');
    if (!drawer) return;
    renderDrawer(loadCart());
    revealDialog(drawer, drawer.querySelector('.cart-drawer-panel'), 'cart-open');
  }

  function closeDrawer() {
    const drawer = document.getElementById('cart-drawer');
    concealDialog(drawer, 'cart-open');
  }

  function readItemData(el) {
    return {
      id: el.dataset.itemId || el.dataset.itemName,
      name: el.dataset.itemName || '',
      price: el.dataset.itemPrice || '',
      desc: el.dataset.itemDesc || '',
      image: el.dataset.itemImage || '',
      category: el.dataset.itemCategory || '',
      modifiersRaw: el.dataset.itemModifiers || '',
      defaultProtein: el.dataset.itemDefaultProtein || '',
    };
  }

  function validateRequiredModifiers(modal) {
    const status = modal.querySelector('[data-modal-status]');
    if (status) {
      status.textContent = '';
      status.hidden = true;
    }
    const modifiers = parseModifiers(modal.dataset.itemModifiers);
    for (const mod of modifiers) {
      if (!mod.required) continue;
      const group = modal.querySelector('[data-modifier-group="' + mod.id + '"]');
      if (!group) continue;
      const checked = group.querySelector('input:checked');
      if (!checked) {
        const message = 'Please choose: ' + mod.label;
        if (status) {
          status.textContent = message;
          status.hidden = false;
        }
        group.classList.add('modifier-group--invalid');
        const first = group.querySelector('input');
        if (first) first.focus();
        return false;
      }
      group.classList.remove('modifier-group--invalid');
    }
    return true;
  }

  document.addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-action="add-cart"]');
    if (addBtn) {
      e.stopPropagation();
      const card = addBtn.closest('[data-item-name]');
      if (!card) return;
      const data = readItemData(card);
      const mods = parseModifiers(data.modifiersRaw);
      if (mods.length) {
        openModal(data);
        return;
      }
      addItem(data, []);
      openDrawer();
      return;
    }

    const modalAdd = e.target.closest('[data-action="modal-add"]');
    if (modalAdd) {
      const modal = document.getElementById('menu-modal');
      if (!modal) return;
      if (!validateRequiredModifiers(modal)) return;
      const selections = collectSelectedModifiers(modal);
      addItem(readItemData(modal), selections);
      closeModal(false);
      openDrawer();
      return;
    }

    const cartToggle = e.target.closest('[data-action="toggle-cart"]');
    if (cartToggle) {
      const drawer = document.getElementById('cart-drawer');
      if (drawer && !drawer.hidden) closeDrawer();
      else openDrawer();
      return;
    }

    const navToggle = e.target.closest('[data-action="toggle-nav"]');
    if (navToggle) {
      const isOpen = document.body.classList.toggle('nav-open');
      navToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      navToggle.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
      return;
    }

    if (e.target.closest('.nav-links a')) {
      document.body.classList.remove('nav-open');
      const toggle = document.querySelector('[data-action="toggle-nav"]');
      if (toggle) {
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Open menu');
      }
    }

    const closeModalBtn = e.target.closest('[data-action="close-modal"]');
    if (closeModalBtn) {
      closeModal();
      return;
    }

    const closeCartBtn = e.target.closest('[data-action="close-cart"]');
    if (closeCartBtn) {
      closeDrawer();
      return;
    }

    if (e.target.id === 'menu-modal') {
      closeModal();
      return;
    }
    if (e.target.id === 'cart-drawer') {
      closeDrawer();
      return;
    }

    const card = e.target.closest('.menu-item-trigger');
    if (card && !e.target.closest('button')) {
      openModal(readItemData(card));
    }

    const sideItem = e.target.closest('.side-menu-item-trigger');
    if (sideItem && !e.target.closest('button')) {
      openModal(readItemData(sideItem));
    }

    const qtyBtn = e.target.closest('.cart-qty-btn, .cart-remove');
    if (qtyBtn) {
      const items = loadCart();
      const idx = parseInt(qtyBtn.dataset.index, 10);
      if (Number.isNaN(idx) || !items[idx]) return;
      const action = qtyBtn.dataset.action;
      if (action === 'inc') items[idx].qty += 1;
      else if (action === 'dec') {
        items[idx].qty -= 1;
        if (items[idx].qty <= 0) items.splice(idx, 1);
      } else if (action === 'remove') items.splice(idx, 1);
      saveCart(items);
    }
  });

  document.addEventListener('keydown', (e) => {
    trapDialogFocus(e);
    if (e.key === 'Escape') {
      const modal = document.getElementById('menu-modal');
      const drawer = document.getElementById('cart-drawer');
      if (modal && !modal.hidden) closeModal();
      else if (drawer && !drawer.hidden) closeDrawer();
      else if (document.body.classList.contains('nav-open')) {
        document.body.classList.remove('nav-open');
        const toggle = document.querySelector('[data-action="toggle-nav"]');
        if (toggle) {
          toggle.setAttribute('aria-expanded', 'false');
          toggle.setAttribute('aria-label', 'Open menu');
          toggle.focus();
        }
      }
    }
    const card = e.target.closest('.menu-item-trigger, .side-menu-item-trigger');
    if (card && e.target.closest('button, a, input, select, textarea')) return;
    if (card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openModal(readItemData(card));
    }
  });

  document.addEventListener('change', (e) => {
    const group = e.target.closest('[data-modifier-group]');
    if (!group) return;
    group.classList.remove('modifier-group--invalid');
    const modal = group.closest('#menu-modal');
    const status = modal && modal.querySelector('[data-modal-status]');
    if (status) {
      status.textContent = '';
      status.hidden = true;
    }
    if (modal) updateModalPrice(modal);
  });

  const checkoutUrl = document.body.dataset.checkoutUrl || 'contact.html';
  const checkoutMode = document.body.dataset.checkoutMode || 'inquiry';
  const guestFields = document.querySelector('[data-cart-guest]');
  const unavailableNote = document.querySelector('[data-cart-unavailable]');
  const checkoutError = document.querySelector('[data-cart-error]');
  function locationKey(loc) {
    return String((loc && (loc.id || loc.source_id)) || '');
  }

  const locations = (function readLocations() {
    try {
      const parsed = JSON.parse(document.body.dataset.locations || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  (function setupLocationPicker() {
    const wrap = document.querySelector('[data-cart-location]');
    const select = document.querySelector('[data-cart-location-select]');
    if (!wrap || !select) return;
    if (locations.length < 2) {
      wrap.hidden = true;
      if (locations[0]) {
        select.innerHTML =
          '<option value="' +
          escapeHtml(locationKey(locations[0])) +
          '">' +
          escapeHtml(locations[0].name) +
          '</option>';
      }
      return;
    }
    wrap.hidden = false;
    select.innerHTML =
      '<option value="">Choose a location</option>' +
      locations
        .map(function (loc) {
          return (
            '<option value="' +
            escapeHtml(locationKey(loc)) +
            '">' +
            escapeHtml(loc.name) +
            (loc.address ? ' — ' + escapeHtml(loc.address) : '') +
            '</option>'
          );
        })
        .join('');
  })();

  if (guestFields) guestFields.hidden = checkoutMode !== 'stripe';
  if (unavailableNote) unavailableNote.hidden = checkoutMode !== 'unavailable';

  document.querySelectorAll('.cart-checkout').forEach((link) => {
    if (checkoutMode === 'unavailable') {
      link.hidden = true;
      return;
    }
    const setHref = () => {
      link.setAttribute('href', checkoutUrl);
    };
    setHref();
    if (checkoutMode === 'inquiry') {
      link.addEventListener('click', () => {
        try {
          sessionStorage.setItem('tablr-order-intent', storageKey);
        } catch {
          // The contact page can still be reached without the prefill.
        }
      });
      return;
    }
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      const items = loadCart();
      if (!items.length) return;
      if (checkoutError) {
        checkoutError.hidden = true;
        checkoutError.textContent = '';
      }
      const select = document.querySelector('[data-cart-location-select]');
      const locationId =
        select && select.value
          ? select.value
          : locations[0]
            ? locationKey(locations[0])
            : '';
      if (locations.length > 1 && !locationId) {
        if (checkoutError) {
          checkoutError.textContent = 'Choose a pickup location.';
          checkoutError.hidden = false;
        }
        return;
      }
      const nameInput = document.querySelector('[data-cart-name]');
      const phoneInput = document.querySelector('[data-cart-phone]');
      link.setAttribute('aria-disabled', 'true');
      try {
        const res = await fetch(checkoutUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: items.map((item) => ({
              name: item.name,
              qty: item.qty,
              price: item.price,
              modifiers: item.modifiers || [],
            })),
            taxMode: taxMode,
            taxRate: taxRate || undefined,
            locationId: locationId || undefined,
            customerName: nameInput ? nameInput.value : '',
            customerPhone: phoneInput ? phoneInput.value : '',
            fulfillment: 'pickup',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) {
          throw new Error(data.error || 'Could not start checkout.');
        }
        window.location.href = data.url;
      } catch (err) {
        if (checkoutError) {
          checkoutError.textContent =
            err instanceof Error ? err.message : 'Could not start checkout.';
          checkoutError.hidden = false;
        }
      } finally {
        link.removeAttribute('aria-disabled');
      }
    });
  });

  // Header styles change chrome once the page leaves the top of the hero.
  // rAF-throttled so the scroll handler never runs layout per event.
  const header = document.querySelector('.nav');
  if (header) {
    let ticking = false;
    const syncScrollState = () => {
      ticking = false;
      document.body.classList.toggle('is-scrolled', window.scrollY > 12);
    };
    window.addEventListener(
      'scroll',
      () => {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(syncScrollState);
      },
      { passive: true },
    );
    syncScrollState();
  }

  const items = loadCart();
  updateBadge(items);
  renderDrawer(items);

  const contactMessage = document.querySelector('[data-contact-message]');
  if (contactMessage && items.length) {
    let hasOrderIntent = false;
    try {
      hasOrderIntent = sessionStorage.getItem('tablr-order-intent') === storageKey;
      if (hasOrderIntent) sessionStorage.removeItem('tablr-order-intent');
    } catch {
      hasOrderIntent = false;
    }
    if (hasOrderIntent && !contactMessage.value) {
      contactMessage.value = orderSummary(items);
      const subject = contactMessage.form && contactMessage.form.querySelector('input[name="_subject"]');
      if (subject) subject.value = 'Order request — ' + business;
      contactMessage.focus();
    }
  }
})();
