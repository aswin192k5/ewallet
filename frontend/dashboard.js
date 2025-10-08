
document.addEventListener('DOMContentLoaded', () => {
  const mac = getQueryParam('mac') || sessionStorage.getItem('deviceMac');
  const username = sessionStorage.getItem('username');

  if (!username) {
    alert('Please login first.');
    window.location.href = 'login.html';
    return;
  }
  if (!mac) {
    alert('No device MAC address provided.');
    return;
  }

  sessionStorage.setItem('deviceMac', mac);
  const formattedMac = mac.replace(/-/g, ':').toUpperCase();
  const macElement = document.getElementById('macAddress');
  if (macElement) macElement.textContent = formattedMac;

  const esp32BaseUrl = "http://10.108.95.235";
  const backendBase = "http://localhost:8080";
  const FETCH_INTERVAL_MS = 3000;
  const TARIFF_RUPEES_PER_KWH = 8.0;   // cost per kWh
  const CONSUME_SYNC_THRESHOLD_KWH = 0.00001; // ~10 mWh threshold

  const liveEnergyEl = document.getElementById('liveEnergy');
  const voltageEl = document.getElementById('voltage');
  const currentEl = document.getElementById('current');
  const powerEl = document.getElementById('power'); // <-- new: Power card
  const balanceBox = document.getElementById('balanceBox');
  const monthlyUsage = document.getElementById('monthlyUsage');
  const totalUsed = document.getElementById('totalUsed');
  const remainingEnergy = document.getElementById('remainingEnergy');
  const predictedBill = document.getElementById('predictedBill');

  const rechargeAmountInput = document.getElementById('rechargeAmount');
  const rechargeBtn = document.getElementById('rechargeBtn');

  const monthlyInput = document.getElementById('monthlyInput');
  const setMonthlyBtn = document.getElementById('setMonthlyBtn');

  const monthlyKwhInput = document.getElementById('monthlyKwhInput');
  const allocateKwhBtn = document.getElementById('allocateKwhBtn');
  const resetMonthlyBtn = document.getElementById('resetMonthlyBtn');

  const powerOnBtn = document.getElementById('powerOnBtn');
  const powerOffBtn = document.getElementById('powerOffBtn');
  const powerStatus = document.getElementById('powerStatus');

  const relaySwitch1 = document.getElementById('relaySwitch1');
  const relaySwitch2 = document.getElementById('relaySwitch2');
  const relayStatus1 = document.getElementById('relayStatus1');
  const relayStatus2 = document.getElementById('relayStatus2');

  let energyChart = null;
  const canvas = document.getElementById('energyChart');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    energyChart = new Chart(ctx, {
      type: 'line',
      data: { labels: [], datasets: [{ label: 'Power (W)', data: [], borderColor: 'rgb(75,192,192)', tension: 0.3 }]},
      options: { responsive: true, animation: false, scales: { x: { title: { display: true, text: 'Time' } }, y: { title: { display: true, text: 'Watts' } } } }
    });
  }

  let lastFetchTime = Date.now();
  let accumulatedKwhSinceLastSync = 0;

  let localRemainingKwh = null;

  async function loadBudget() {
    try {
      const res = await fetch(`${backendBase}/api/user/budget/${encodeURIComponent(username)}`);
      if (!res.ok) {
        console.warn('Budget fetch failed:', res.status, await safeText(res));
        return;
      }
      const data = await res.json();
      const available = parseFloat(data.availableBalance || 0);
      const allocated = parseFloat(data.allocatedEnergyKwh || 0);
      const used = parseFloat(data.usedEnergyKwh || 0);
      const remaining = Math.max(0, (allocated - used));

      balanceBox && (balanceBox.textContent = available.toFixed(2));
      monthlyUsage && (monthlyUsage.textContent = allocated.toFixed(4) + ' kWh');
      totalUsed && (totalUsed.textContent = used.toFixed(4) + ' kWh');
      remainingEnergy && (remainingEnergy.textContent = remaining.toFixed(4) + ' kWh');

      localRemainingKwh = remaining;

      const backendPredict = data.predictiveBill != null ? parseFloat(data.predictiveBill) : null;
      if (backendPredict != null && !Number.isNaN(backendPredict)) {
        predictedBill && (predictedBill.textContent = '₹' + backendPredict.toFixed(2));
      } else {
        predictedBill && (predictedBill.textContent = '₹' + (used * TARIFF_RUPEES_PER_KWH).toFixed(2));
      }

      if (allocated > 0 && allocateKwhBtn) allocateKwhBtn.disabled = true;
    } catch (err) {
      console.warn('Could not load budget:', err);
    }
  }
  loadBudget();

  if (rechargeBtn) rechargeBtn.addEventListener('click', async () => {
    const amount = parseFloat(rechargeAmountInput.value);
    if (isNaN(amount) || amount <= 0) { alert('Enter valid amount'); return; }
    try {
      const res = await fetch(`${backendBase}/api/user/recharge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, amount })
      });
      if (!res.ok) {
        const txt = await safeText(res);
        alert('Recharge failed: ' + txt);
        return;
      }
      const data = await res.json();
      balanceBox && (balanceBox.textContent = (data.availableBalance || 0).toFixed(2));
      rechargeAmountInput.value = '';
      alert('Recharge successful');
    } catch (err) {
      console.error('Recharge error', err);
      alert('Recharge request failed');
    }
  });

  if (setMonthlyBtn) setMonthlyBtn.addEventListener('click', async () => {
    const rupees = parseFloat(monthlyInput.value);
    if (isNaN(rupees) || rupees <= 0) { alert('Enter valid amount in ₹'); return; }

    const availableBalance = parseFloat(balanceBox && balanceBox.textContent || 0);
    if (rupees > availableBalance) { alert('Insufficient balance'); return; }

    const allocatedKwh = rupees / TARIFF_RUPEES_PER_KWH;
    try {
      const res = await fetch(`${backendBase}/api/user/allocate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, amountKwh: allocatedKwh, fromBalance: true })
      });
      if (!res.ok) {
        alert('Allocation failed: ' + await safeText(res));
        return;
      }
      const data = await res.json();
      balanceBox && (balanceBox.textContent = (data.availableBalance || 0).toFixed(2));
      monthlyUsage && (monthlyUsage.textContent = parseFloat(data.allocatedEnergyKwh).toFixed(4) + ' kWh');
      remainingEnergy && (remainingEnergy.textContent = parseFloat(data.remainingEnergyKwh).toFixed(4) + ' kWh');
      localRemainingKwh = parseFloat(data.remainingEnergyKwh) || localRemainingKwh;
      if (allocateKwhBtn) allocateKwhBtn.disabled = true;
      monthlyInput.value = '';
      alert(`₹${rupees} added as ${allocatedKwh.toFixed(4)} kWh to monthly allocation.`);
    } catch (err) {
      console.error('Allocation error', err);
      alert('Allocation request failed');
    }
  });

  if (allocateKwhBtn) allocateKwhBtn.addEventListener('click', async () => {
    const amountKwh = parseFloat(monthlyKwhInput.value);
    if (isNaN(amountKwh) || amountKwh <= 0) { alert('Enter valid kWh'); return; }
    try {
      const res = await fetch(`${backendBase}/api/user/allocate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, amountKwh, fromBalance: false })
      });
      if (!res.ok) {
        alert('Allocation failed: ' + await safeText(res));
        return;
      }
      const data = await res.json();
      monthlyUsage && (monthlyUsage.textContent = parseFloat(data.allocatedEnergyKwh).toFixed(4) + ' kWh');
      remainingEnergy && (remainingEnergy.textContent = parseFloat(data.remainingEnergyKwh).toFixed(4) + ' kWh');
      localRemainingKwh = parseFloat(data.remainingEnergyKwh) || localRemainingKwh;
      allocateKwhBtn.disabled = true;
      monthlyKwhInput.value = '';
      alert('Energy allocated for this month successfully.');
    } catch (err) {
      console.error('Allocation error', err);
      alert('Allocation request failed');
    }
  });

  if (resetMonthlyBtn) resetMonthlyBtn.addEventListener('click', async () => {
    if (!confirm('Reset monthly allocation?')) return;
    try {
      const res = await fetch(`${backendBase}/api/user/resetMonthly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username })
      });
      if (!res.ok) { alert('Reset failed: ' + await safeText(res)); return; }
      alert('Monthly allocation reset.');
      monthlyUsage && (monthlyUsage.textContent = '0.0000 kWh');
      totalUsed && (totalUsed.textContent = '0.0000 kWh');
      remainingEnergy && (remainingEnergy.textContent = '0.0000 kWh');
      predictedBill && (predictedBill.textContent = '₹0.00');
      localRemainingKwh = 0;
      if (allocateKwhBtn) allocateKwhBtn.disabled = false;
    } catch (err) {
      console.error('Reset error', err);
      alert('Reset request failed');
    }
  });

  async function controlRelay(channel, state) {
    try {
      const res = await fetch(`${esp32BaseUrl}/relay/${channel}/${state}`, { method: 'GET' });
      if (!res.ok) console.warn(`Relay ${channel} control returned ${res.status}`);
    } catch (err) {
      console.error('Relay control failed', err);
    }
  }

  if (powerOnBtn) powerOnBtn.addEventListener('click', async () => {
    const remaining = parseDisplayedKwh(remainingEnergy);
    if (remaining <= 0) { alert('Cannot turn on: No remaining energy'); return; }
    powerStatus && (powerStatus.textContent = 'Power: ON ⚡');
    await controlRelay(1, 'on'); await controlRelay(2, 'on');
    if (relaySwitch1) relaySwitch1.checked = true;
    if (relaySwitch2) relaySwitch2.checked = true;
    relayStatus1 && (relayStatus1.textContent = 'Relay 1: ON ⚡');
    relayStatus2 && (relayStatus2.textContent = 'Relay 2: ON ⚡');
  });
  if (powerOffBtn) powerOffBtn.addEventListener('click', async () => {
    powerStatus && (powerStatus.textContent = 'Power: OFF ❌');
    await controlRelay(1, 'off'); await controlRelay(2, 'off');
    if (relaySwitch1) relaySwitch1.checked = false;
    if (relaySwitch2) relaySwitch2.checked = false;
    relayStatus1 && (relayStatus1.textContent = 'Relay 1: OFF ❌');
    relayStatus2 && (relayStatus2.textContent = 'Relay 2: OFF ❌');
  });

  if (relaySwitch1) relaySwitch1.addEventListener('change', async () => {
    await controlRelay(1, relaySwitch1.checked ? 'on' : 'off');
    relayStatus1 && (relayStatus1.textContent = relaySwitch1.checked ? 'Relay 1: ON ⚡' : 'Relay 1: OFF ❌');
  });
  if (relaySwitch2) relaySwitch2.addEventListener('change', async () => {
    await controlRelay(2, relaySwitch2.checked ? 'on' : 'off');
    relayStatus2 && (relayStatus2.textContent = relaySwitch2.checked ? 'Relay 2: ON ⚡' : 'Relay 2: OFF ❌');
  });

  async function fetchLiveData() {
    try {
      const response = await fetch(`${esp32BaseUrl}/data`, { cache: "no-store" });
      if (!response.ok) { console.warn('ESP32 fetch failed', response.status); return; }
      const data = await response.json();

      // prefer power provided by ESP32 (named "power") if present, otherwise compute
      const voltage = safeParseNumber(data.voltage, 0); // volts
      const currentA = safeParseNumber(data.current, 0); // amps
      const espPower = data.power != null ? safeParseNumber(data.power, voltage * currentA) : (voltage * currentA); // watts

      // Update UI
      voltageEl && (voltageEl.textContent = voltage.toFixed(2) + ' V');
      currentEl && (currentEl.textContent = (currentA * 1000).toFixed(2) + ' mA');
      liveEnergyEl && (liveEnergyEl.textContent = (espPower / 1000).toFixed(4) + ' kW (' + espPower.toFixed(2) + ' W)');
      powerEl && (powerEl.textContent = espPower.toFixed(2) + ' W');

      // Chart update
      if (energyChart) {
        const now = new Date().toLocaleTimeString();
        if (energyChart.data.labels.length >= 20) {
          energyChart.data.labels.shift();
          energyChart.data.datasets[0].data.shift();
        }
        energyChart.data.labels.push(now);
        energyChart.data.datasets[0].data.push(espPower);
        energyChart.update();
      }

      // integrate kWh
      const nowTs = Date.now();
      const elapsedSec = Math.max(0.001, (nowTs - lastFetchTime) / 1000.0);
      lastFetchTime = nowTs;
      const consumedKwh = (espPower * elapsedSec) / 3600000.0; // W * s -> Wh -> kWh
      accumulatedKwhSinceLastSync += consumedKwh;

      // Locally decrement remaining for smoother UI (non-authoritative)
      if (localRemainingKwh == null) {
        // try to sync from displayed UI if not set
        localRemainingKwh = parseDisplayedKwh(remainingEnergy);
      }
      if (localRemainingKwh != null) {
        localRemainingKwh = Math.max(0, localRemainingKwh - consumedKwh);
        remainingEnergy && (remainingEnergy.textContent = localRemainingKwh.toFixed(4) + ' kWh');
      }

      // send to backend when threshold reached
      if (accumulatedKwhSinceLastSync >= CONSUME_SYNC_THRESHOLD_KWH) {
        const res = await fetch(`${backendBase}/api/user/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, consumedKwh: accumulatedKwhSinceLastSync })
        });

        // read body safely (even if not ok)
        const body = res.headers.get('content-type') && res.headers.get('content-type').includes('application/json') ? await res.json() : null;

        if (!res.ok) {
          console.warn('Backend consume failed:', res.status, await safeText(res));
        } else {
          // update UI from backend authoritative response
          const used = parseFloat((body && body.usedEnergyKwh) || 0);
          const remaining = parseFloat((body && body.remainingEnergyKwh) || 0);
          const backendPredict = body && body.predictiveBill != null ? parseFloat(body.predictiveBill) : (used * TARIFF_RUPEES_PER_KWH);

          totalUsed && (totalUsed.textContent = used.toFixed(4) + ' kWh');
          remainingEnergy && (remainingEnergy.textContent = remaining.toFixed(4) + ' kWh');
          predictedBill && (predictedBill.textContent = '₹' + backendPredict.toFixed(2));

          // sync localRemaining to backend value
          localRemainingKwh = remaining;

          // reset accumulator
          accumulatedKwhSinceLastSync = 0;

          // auto relay control based on remaining energy
          if (remaining <= 0) {
            await controlRelay(1, 'off'); await controlRelay(2, 'off');
            if (relaySwitch1) relaySwitch1.checked = false;
            if (relaySwitch2) relaySwitch2.checked = false;
            relayStatus1 && (relayStatus1.textContent = 'Relay 1: OFF ❌');
            relayStatus2 && (relayStatus2.textContent = 'Relay 2: OFF ❌');
            powerStatus && (powerStatus.textContent = 'Power: OFF ❌');
            alert('Remaining energy reached 0 — system turned off.');
          } else {
            powerStatus && (powerStatus.textContent = 'Power: ON ⚡');
            // ensure relays are on visually
            if (relaySwitch1 && !relaySwitch1.checked) { await controlRelay(1, 'on'); relaySwitch1.checked = true; relayStatus1 && (relayStatus1.textContent = 'Relay 1: ON ⚡'); }
            if (relaySwitch2 && !relaySwitch2.checked) { await controlRelay(2, 'on'); relaySwitch2.checked = true; relayStatus2 && (relayStatus2.textContent = 'Relay 2: ON ⚡'); }
          }
        }
      }

    } catch (err) {
      console.warn('⚠️ Live fetch failed:', err);
    }
  }

  // start loops
  lastFetchTime = Date.now();
  fetchLiveData();
  setInterval(fetchLiveData, FETCH_INTERVAL_MS);
  setInterval(loadBudget, 10000);

  // -------------------- Utilities --------------------
  function safeParseNumber(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseDisplayedKwh(el) {
    if (!el) return 0;
    const txt = (el.textContent || el.innerText || '').toString().trim();
    const num = parseFloat(txt.replace(/[^\d.-]/g, ''));
    return Number.isFinite(num) ? num : 0;
  }

  async function safeText(response) {
    try {
      return await response.text();
    } catch (e) {
      return String(e);
    }
  }

});

// helper
function getQueryParam(param) { return new URLSearchParams(window.location.search).get(param); }
