/* ==========================================================
   Block Blast! — Admin Dashboard Controller (Supabase)
   ========================================================== */
(() => {
  "use strict";

  const SUPABASE_CONFIG = {
    url: "https://ynoxcdthrytccnacpnaa.supabase.co",
    anonKey: "sb_publishable_N6EbRbX5gTo4nQlmi8gYmg_z7niC8Ik",
    emailDomain: "blockblast.local",
  };

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    alert("Không tải được thư viện Supabase JS. Vui lòng kiểm tra kết nối mạng.");
    return;
  }

  const sb = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: "bb_admin_auth_v1", // tách phiên admin với phiên người chơi trên cùng trình duyệt
    },
  });

  const $ = (id) => document.getElementById(id);

  const TAB_TITLES = {
    overview: "Tổng quan",
    accounts: "Quản lí tài khoản",
    "code-single": "Code 1 người nhập",
    "code-global": "Code toàn server",
    gifts: "Tặng xu",
  };

  let adminUsername = "admin";
  let activeTab = "overview";
  let singleFilter = "all";
  let cachedSingleCodes = [];

  // ---------- Tiện ích ----------
  function escapeHtml(str) {
    return String(str ?? "").replace(
      /[&<>"']/g,
      (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
    );
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString("vi-VN");
  }

  function fmtDateTime(iso) {
    if (!iso) return "—";
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function fmtDate(iso) {
    if (!iso) return "Không giới hạn";
    return new Date(iso).toLocaleDateString("vi-VN");
  }

  function remainingBeforeAutoDelete(lastUsedIso) {
    if (!lastUsedIso) return "";
    const deleteAt = new Date(lastUsedIso).getTime() + 24 * 3600 * 1000;
    const ms = deleteAt - Date.now();
    if (ms <= 0) return "Sắp tự xoá";
    const hrs = Math.floor(ms / 3600000);
    const mins = Math.floor((ms % 3600000) / 60000);
    return `Tự xoá sau ${hrs}g ${mins}p`;
  }

  function randomCode(prefix) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let body = "";
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (const b of bytes) body += chars[b % chars.length];
    return `${prefix}${body}`;
  }

  function toast(msg, type = "info") {
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    $("toast-layer").appendChild(el);
    while ($("toast-layer").children.length > 3) $("toast-layer").firstElementChild.remove();
    setTimeout(() => el.classList.add("is-leaving"), 2800);
    setTimeout(() => el.remove(), 3100);
  }

  function friendlyErr(err) {
    const msg = String(err?.message || "Có lỗi xảy ra");
    if (msg.includes("Invalid login credentials")) return "Sai tên tài khoản hoặc mật khẩu";
    if (msg.includes("Could not find the function") || msg.includes("does not exist")) {
      return "Chưa chạy file supabase_admin.sql trên Supabase SQL Editor!";
    }
    return msg;
  }

  function stripDomain(raw) {
    return String(raw || "")
      .trim()
      .replace(new RegExp(`@${SUPABASE_CONFIG.emailDomain.replace(/\./g, "\\.")}$`, "i"), "");
  }

  function openModal(id) {
    closeAllModals();
    const el = $(id);
    if (el) el.hidden = false;
  }

  function closeAllModals() {
    document.querySelectorAll(".modal-backdrop").forEach((m) => (m.hidden = true));
  }

  // ---------- Đăng nhập & xác thực quyền Admin ----------
  async function verifyAdminSession() {
    const { data: sess } = await sb.auth.getSession();
    if (!sess?.session) return false;

    const { data: isAdm, error } = await sb.rpc("is_admin");
    if (error) {
      throw new Error(friendlyErr(error));
    }
    if (!isAdm) {
      await sb.auth.signOut();
      throw new Error("Tài khoản này không có quyền Admin (chưa có trong bảng admin_users).");
    }

    const { data: prof } = await sb
      .from("profiles")
      .select("username")
      .eq("id", sess.session.user.id)
      .maybeSingle();

    adminUsername = prof?.username || "admin";
    $("admin-name").textContent = adminUsername;
    $("admin-avatar").textContent = adminUsername.charAt(0).toUpperCase();
    document.querySelectorAll(".js-admin-name").forEach((el) => (el.textContent = adminUsername));
    return true;
  }

  function showApp(loggedIn) {
    $("login-screen").hidden = loggedIn;
    $("admin-app").hidden = !loggedIn;
  }

  async function onLoginSubmit(e) {
    e.preventDefault();
    $("login-error").textContent = "";
    const username = stripDomain($("login-username").value);
    const password = $("login-password").value;
    if (!username || !password) {
      $("login-error").textContent = "Vui lòng nhập tên tài khoản và mật khẩu";
      return;
    }

    const btn = $("login-submit");
    btn.disabled = true;
    try {
      const { error } = await sb.auth.signInWithPassword({
        email: `${username.toLowerCase()}@${SUPABASE_CONFIG.emailDomain}`,
        password,
      });
      if (error) throw new Error(friendlyErr(error));

      const ok = await verifyAdminSession();
      if (!ok) throw new Error("Không xác thực được phiên Admin");
      $("login-password").value = "";
      showApp(true);
      toast(`Chào mừng ${adminUsername} quay lại!`, "success");
      await loadActiveTab();
    } catch (err) {
      $("login-error").textContent = friendlyErr(err);
    } finally {
      btn.disabled = false;
    }
  }

  async function onLogout() {
    if (!window.confirm("Đăng xuất khỏi trang Admin?")) return;
    await sb.auth.signOut();
    closeAllModals();
    showApp(false);
    toast("Đã đăng xuất");
  }

  // ---------- Chuyển Tab ----------
  function switchTab(tab) {
    activeTab = tab;
    $("page-title").textContent = TAB_TITLES[tab] || "Quản trị";
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.hidden = p.dataset.panel !== tab;
    });
    loadActiveTab();
  }

  async function loadActiveTab() {
    try {
      if (activeTab === "overview") await loadOverview();
      else if (activeTab === "accounts") await loadUsers($("user-search-input").value);
      else if (activeTab === "code-single") await loadSingleCodes();
      else if (activeTab === "code-global") await loadGlobalCodes();
      else if (activeTab === "gifts") await loadGifts();
    } catch (err) {
      toast(friendlyErr(err), "error");
    }
  }

  // ---------- TAB 1: TỔNG QUAN ----------
  async function loadOverview() {
    const { data, error } = await sb.rpc("admin_stats");
    if (error) throw error;
    $("stat-users").textContent = fmtNum(data.totalUsers);
    $("stat-locked").textContent = fmtNum(data.lockedUsers);
    $("stat-coins").textContent = fmtNum(data.totalCoins);
    $("stat-gifts").textContent = fmtNum(data.unclaimedGifts);
    $("stat-single-active").textContent = fmtNum(data.activeSingleCodes);
    $("stat-single-used").textContent = fmtNum(data.usedSingleCodes);
    $("stat-global-active").textContent = fmtNum(data.activeGlobalCodes);
    $("stat-today").textContent = fmtNum(data.todayPlayers);
  }

  // ---------- TAB 2: QUẢN LÍ TÀI KHOẢN ----------
  async function loadUsers(search = "") {
    const tbody = $("users-tbody");
    tbody.innerHTML = `<tr><td class="empty-cell" colspan="7">Đang tải...</td></tr>`;
    const { data, error } = await sb.rpc("admin_list_users", { p_search: String(search || "").trim() });
    if (error) throw error;

    const rows = data || [];
    $("users-count").textContent = `${rows.length} tài khoản`;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td class="empty-cell" colspan="7">Không tìm thấy tài khoản nào</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((u) => {
        const badge = u.is_admin_user
          ? `<span class="pill pill-gold">Admin</span>`
          : u.is_locked
            ? `<span class="pill pill-red">Đã khoá</span>${u.lock_reason ? `<span class="sub-note">${escapeHtml(u.lock_reason)}</span>` : ""}`
            : `<span class="pill pill-green">Hoạt động</span>`;

        const actionBtn = u.is_admin_user
          ? `<span class="sub-note">Tài khoản quản trị</span>`
          : u.is_locked
            ? `<button class="btn btn-primary btn-xs" type="button" data-unlock-id="${escapeHtml(u.id)}" data-username="${escapeHtml(u.username)}">🔓 Mở lại</button>`
            : `<button class="btn btn-danger btn-xs" type="button" data-lock-id="${escapeHtml(u.id)}" data-username="${escapeHtml(u.username)}">🔒 Khoá</button>`;

        return `<tr>
          <td><strong>${escapeHtml(u.username)}</strong></td>
          <td class="coin-val">${fmtNum(u.coins)} xu</td>
          <td>${fmtNum(u.best_classic)}</td>
          <td>${fmtNum(u.best_adventure)} <span class="sub-note">Màn ${u.unlocked_stage}/12</span></td>
          <td>${badge}</td>
          <td>${fmtDateTime(u.created_at)}</td>
          <td>
            <div class="cell-actions">
              ${actionBtn}
              <button class="btn btn-ghost btn-xs" type="button" data-quick-gift="${escapeHtml(u.username)}">💸 Tặng xu</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  async function onUsersClick(e) {
    const lockBtn = e.target.closest("[data-lock-id]");
    if (lockBtn) {
      $("lock-user-id").value = lockBtn.dataset.lockId;
      $("lock-username").textContent = lockBtn.dataset.username;
      $("lock-reason").value = "";
      openModal("lock-modal");
      setTimeout(() => $("lock-reason").focus(), 60);
      return;
    }

    const unlockBtn = e.target.closest("[data-unlock-id]");
    if (unlockBtn) {
      const uname = unlockBtn.dataset.username;
      if (!window.confirm(`Mở khoá lại tài khoản "${uname}"?`)) return;
      unlockBtn.disabled = true;
      try {
        const { error } = await sb.rpc("admin_set_user_lock", {
          p_user_id: unlockBtn.dataset.unlockId,
          p_locked: false,
          p_reason: "",
        });
        if (error) throw error;
        toast(`Đã mở khoá tài khoản ${uname}`, "success");
        await loadUsers($("user-search-input").value);
      } catch (err) {
        toast(friendlyErr(err), "error");
        unlockBtn.disabled = false;
      }
      return;
    }

    const giftBtn = e.target.closest("[data-quick-gift]");
    if (giftBtn) {
      $("g1-to").value = giftBtn.dataset.quickGift;
      switchTab("gifts");
      setTimeout(() => $("g1-amount").focus(), 80);
    }
  }

  async function onLockSubmit(e) {
    e.preventDefault();
    const btn = $("lock-confirm-btn");
    btn.disabled = true;
    try {
      const { error } = await sb.rpc("admin_set_user_lock", {
        p_user_id: $("lock-user-id").value,
        p_locked: true,
        p_reason: $("lock-reason").value.trim(),
      });
      if (error) throw error;
      closeAllModals();
      toast(`Đã khoá tài khoản ${$("lock-username").textContent}`, "success");
      await loadUsers($("user-search-input").value);
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- TAB 3: CODE 1 NGƯỜI NHẬP ----------
  async function loadSingleCodes() {
    const tbody = $("single-codes-tbody");
    tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Đang tải & dọn code quá 1 ngày...</td></tr>`;
    const { data, error } = await sb.rpc("admin_list_codes", { p_type: "single" });
    if (error) throw error;

    cachedSingleCodes = data || [];
    const usedCount = cachedSingleCodes.filter((c) => c.uses >= 1).length;
    const activeCount = cachedSingleCodes.filter((c) => c.uses === 0 && !c.disabled && !isExpired(c.expires_at)).length;

    $("cnt-single-all").textContent = cachedSingleCodes.length;
    $("cnt-single-active").textContent = activeCount;
    $("cnt-single-used").textContent = usedCount;
    $("purge-used-btn").disabled = usedCount === 0;

    renderSingleCodesTable();
  }

  function isExpired(iso) {
    return Boolean(iso && new Date(iso).getTime() <= Date.now());
  }

  function renderSingleCodesTable() {
    const tbody = $("single-codes-tbody");
    const filtered = cachedSingleCodes.filter((c) => {
      if (singleFilter === "used") return c.uses >= 1;
      if (singleFilter === "active") return c.uses === 0 && !c.disabled && !isExpired(c.expires_at);
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Không có mã code nào trong mục này</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((c) => {
        const used = c.uses >= 1;
        const expired = isExpired(c.expires_at);
        let statusHtml = `<span class="pill pill-green">Còn hoạt động</span>`;
        if (used) statusHtml = `<span class="pill pill-gray">Đã nhập</span>`;
        else if (c.disabled) statusHtml = `<span class="pill pill-red">Tạm khoá</span>`;
        else if (expired) statusHtml = `<span class="pill pill-red">Hết hạn</span>`;

        const whoHtml = used
          ? `<strong>${escapeHtml(c.redeemed_by || "Không rõ")}</strong>`
          : `<span class="sub-note">Chưa ai nhập</span>`;

        const timeHtml = used
          ? `${fmtDateTime(c.redeemed_at || c.last_used_at)}<span class="sub-note">${remainingBeforeAutoDelete(c.last_used_at || c.redeemed_at)}</span>`
          : `<span class="sub-note">Hạn: ${fmtDate(c.expires_at)}</span>`;

        return `<tr>
          <td><code>${escapeHtml(c.code)}</code></td>
          <td class="coin-val">+${fmtNum(c.reward)} xu</td>
          <td>${statusHtml}</td>
          <td>${whoHtml}</td>
          <td>${timeHtml}</td>
          <td>
            <div class="cell-actions">
              <button class="btn btn-ghost btn-xs" type="button" data-copy-code="${escapeHtml(c.code)}">📋 Chép</button>
              <button class="btn btn-danger btn-xs" type="button" data-del-code="${escapeHtml(c.code)}" data-code-type="single">Xoá</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  async function onAddSingleCode(e) {
    e.preventDefault();
    const code = $("sc-code").value.trim().toUpperCase();
    const reward = Number($("sc-reward").value);
    const expVal = $("sc-expires").value;
    if (!code || !Number.isInteger(reward) || reward < 1) {
      toast("Vui lòng nhập mã code và số xu hợp lệ", "error");
      return;
    }
    const btn = $("sc-submit");
    btn.disabled = true;
    try {
      const { error } = await sb.rpc("admin_upsert_code", {
        p_code: code,
        p_code_type: "single",
        p_reward: reward,
        p_max_uses: 1,
        p_disabled: false,
        p_expires_at: expVal ? new Date(`${expVal}T23:59:59+07:00`).toISOString() : null,
      });
      if (error) throw error;
      $("sc-code").value = "";
      $("sc-expires").value = "";
      toast(`Đã tạo code 1 người: ${code} (+${fmtNum(reward)} xu)`, "success");
      await loadSingleCodes();
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function onPurgeUsedSingleCodes() {
    if (!window.confirm("Xoá NGAY tất cả code 1 người đã được nhập (không cần chờ 1 ngày)?")) return;
    const btn = $("purge-used-btn");
    btn.disabled = true;
    try {
      const { data, error } = await sb.rpc("admin_purge_used_single_codes");
      if (error) throw error;
      toast(`Đã xoá ${fmtNum(data)} code đã nhập`, "success");
      await loadSingleCodes();
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- TAB 4: CODE TOÀN SERVER ----------
  async function loadGlobalCodes() {
    const tbody = $("global-codes-tbody");
    tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Đang tải...</td></tr>`;
    const { data, error } = await sb.rpc("admin_list_codes", { p_type: "global" });
    if (error) throw error;

    const rows = data || [];
    $("global-codes-count").textContent = `${rows.length} mã`;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Chưa có code toàn server nào</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((c) => {
        const expired = isExpired(c.expires_at);
        const full = c.max_uses > 0 && c.uses >= c.max_uses;
        let statusHtml = `<span class="pill pill-green">Hoạt động</span>`;
        if (c.disabled) statusHtml = `<span class="pill pill-red">Đã khoá</span>`;
        else if (expired) statusHtml = `<span class="pill pill-red">Hết hạn</span>`;
        else if (full) statusHtml = `<span class="pill pill-gray">Hết lượt</span>`;

        const limitText = c.max_uses > 0 ? `${fmtNum(c.uses)} / ${fmtNum(c.max_uses)}` : `${fmtNum(c.uses)} / ∞`;

        return `<tr>
          <td><code>${escapeHtml(c.code)}</code></td>
          <td class="coin-val">+${fmtNum(c.reward)} xu</td>
          <td>${limitText}</td>
          <td>${fmtDate(c.expires_at)}</td>
          <td>${statusHtml}</td>
          <td>
            <div class="cell-actions">
              <button class="btn btn-secondary btn-xs" type="button" data-view-red="${escapeHtml(c.code)}">👁️ Ai đã nhập</button>
              <button class="btn btn-ghost btn-xs" type="button" data-toggle-global="${escapeHtml(c.code)}" data-reward="${c.reward}" data-max="${c.max_uses}" data-disabled="${c.disabled ? "1" : "0"}" data-exp="${escapeHtml(c.expires_at || "")}">
                ${c.disabled ? "Mở" : "Khoá"}
              </button>
              <button class="btn btn-danger btn-xs" type="button" data-del-code="${escapeHtml(c.code)}" data-code-type="global">Xoá</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  async function onAddGlobalCode(e) {
    e.preventDefault();
    const code = $("gc-code").value.trim().toUpperCase();
    const reward = Number($("gc-reward").value);
    const maxUses = Number($("gc-max").value || 0);
    const expVal = $("gc-expires").value;
    if (!code || !Number.isInteger(reward) || reward < 1 || !Number.isInteger(maxUses) || maxUses < 0) {
      toast("Vui lòng nhập đầy đủ thông tin hợp lệ", "error");
      return;
    }
    const btn = $("gc-submit");
    btn.disabled = true;
    try {
      const { error } = await sb.rpc("admin_upsert_code", {
        p_code: code,
        p_code_type: "global",
        p_reward: reward,
        p_max_uses: maxUses,
        p_disabled: false,
        p_expires_at: expVal ? new Date(`${expVal}T23:59:59+07:00`).toISOString() : null,
      });
      if (error) throw error;
      $("gc-code").value = "";
      $("gc-expires").value = "";
      toast(`Đã tạo code toàn server: ${code} (+${fmtNum(reward)} xu)`, "success");
      await loadGlobalCodes();
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function handleCodeTableClick(e) {
    const copyBtn = e.target.closest("[data-copy-code]");
    if (copyBtn) {
      const code = copyBtn.dataset.copyCode;
      try {
        await navigator.clipboard.writeText(code);
        toast(`Đã sao chép code ${code}`, "success");
      } catch {
        toast(`Mã code: ${code}`);
      }
      return;
    }

    const viewBtn = e.target.closest("[data-view-red]");
    if (viewBtn) {
      const code = viewBtn.dataset.viewRed;
      $("red-code-title").textContent = code;
      $("red-list").innerHTML = `<li class="red-item">Đang tải...</li>`;
      openModal("redemptions-modal");
      try {
        const { data, error } = await sb.rpc("admin_code_redemptions", { p_code: code });
        if (error) throw error;
        const list = data || [];
        $("red-list").innerHTML = list.length
          ? list
              .map(
                (r) =>
                  `<li class="red-item"><strong>${escapeHtml(r.username)}</strong><small>${fmtDateTime(r.redeemed_at)}</small></li>`
              )
              .join("")
          : `<li class="red-item"><small>Chưa có ai nhập mã code này</small></li>`;
      } catch (err) {
        $("red-list").innerHTML = `<li class="red-item">${escapeHtml(friendlyErr(err))}</li>`;
      }
      return;
    }

    const toggleBtn = e.target.closest("[data-toggle-global]");
    if (toggleBtn) {
      const nextDisabled = toggleBtn.dataset.disabled !== "1";
      toggleBtn.disabled = true;
      try {
        const { error } = await sb.rpc("admin_upsert_code", {
          p_code: toggleBtn.dataset.toggleGlobal,
          p_code_type: "global",
          p_reward: Number(toggleBtn.dataset.reward),
          p_max_uses: Number(toggleBtn.dataset.max),
          p_disabled: nextDisabled,
          p_expires_at: toggleBtn.dataset.exp || null,
        });
        if (error) throw error;
        toast(nextDisabled ? "Đã tạm khoá code" : "Đã mở lại code", "success");
        await loadGlobalCodes();
      } catch (err) {
        toast(friendlyErr(err), "error");
        toggleBtn.disabled = false;
      }
      return;
    }

    const delBtn = e.target.closest("[data-del-code]");
    if (delBtn) {
      const code = delBtn.dataset.delCode;
      const type = delBtn.dataset.codeType;
      if (!window.confirm(`Xoá vĩnh viễn mã code "${code}"?`)) return;
      delBtn.disabled = true;
      try {
        const { error } = await sb.rpc("admin_delete_code", { p_code: code });
        if (error) throw error;
        toast(`Đã xoá code ${code}`, "success");
        if (type === "single") await loadSingleCodes();
        else await loadGlobalCodes();
      } catch (err) {
        toast(friendlyErr(err), "error");
        delBtn.disabled = false;
      }
    }
  }

  // ---------- TAB 5: TẶNG XU ----------
  async function loadGifts() {
    const tbody = $("gifts-tbody");
    tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Đang tải...</td></tr>`;
    const { data, error } = await sb.rpc("admin_list_gifts");
    if (error) throw error;

    const rows = data || [];
    if (!rows.length) {
      tbody.innerHTML = `<tr><td class="empty-cell" colspan="6">Chưa có lịch sử quà tặng</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (g) => `<tr>
          <td><strong>${escapeHtml(g.from_name)}</strong></td>
          <td>${escapeHtml(g.to_username)}</td>
          <td class="coin-val">+${fmtNum(g.amount)} xu</td>
          <td>${escapeHtml(g.message || "—")}</td>
          <td>${g.claimed ? `<span class="pill pill-gray">Đã nhận</span>` : `<span class="pill pill-gold">Chưa nhận</span>`}</td>
          <td>${fmtDateTime(g.created_at)}</td>
        </tr>`
      )
      .join("");
  }

  async function onGiftOne(e) {
    e.preventDefault();
    const to = $("g1-to").value.trim();
    const amount = Number($("g1-amount").value);
    const msg = $("g1-msg").value.trim();
    if (!to || !Number.isInteger(amount) || amount < 1) {
      toast("Vui lòng nhập tên người nhận và số xu hợp lệ", "error");
      return;
    }
    if (!window.confirm(`Gửi ${fmtNum(amount)} xu cho "${to}" (hiển thị tên ${adminUsername} tặng)?`)) return;

    const btn = $("g1-submit");
    btn.disabled = true;
    try {
      const { error } = await sb.rpc("admin_send_gift", {
        p_to_username: to,
        p_amount: amount,
        p_message: msg,
      });
      if (error) throw error;
      $("gift-one-form").reset();
      toast(`Đã gửi ${fmtNum(amount)} xu cho ${to} (Từ ${adminUsername}) 🎁`, "success");
      await loadGifts();
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function onGiftAll(e) {
    e.preventDefault();
    const amount = Number($("gall-amount").value);
    const msg = $("gall-msg").value.trim();
    if (!Number.isInteger(amount) || amount < 1) {
      toast("Vui lòng nhập số xu hợp lệ", "error");
      return;
    }
    if (!window.confirm(`Phát ${fmtNum(amount)} xu cho TOÀN BỘ người chơi trên server?`)) return;

    const btn = $("gall-submit");
    btn.disabled = true;
    try {
      const { data: count, error } = await sb.rpc("admin_send_gift", {
        p_to_username: "ALL",
        p_amount: amount,
        p_message: msg,
      });
      if (error) throw error;
      $("gift-all-form").reset();
      toast(`Đã phát ${fmtNum(amount)} xu cho ${fmtNum(count)} người chơi 🎉`, "success");
      await loadGifts();
    } catch (err) {
      toast(friendlyErr(err), "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Gắn sự kiện ----------
  function bindEvents() {
    $("login-form").addEventListener("submit", onLoginSubmit);
    $("logout-btn").addEventListener("click", onLogout);
    $("refresh-btn").addEventListener("click", () => loadActiveTab());

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.jump));
    });

    $("user-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      loadUsers($("user-search-input").value).catch((err) => toast(friendlyErr(err), "error"));
    });
    $("users-tbody").addEventListener("click", onUsersClick);
    $("lock-form").addEventListener("submit", onLockSubmit);

    $("single-random-btn").addEventListener("click", () => {
      $("sc-code").value = randomCode("BB1-");
    });
    $("global-random-btn").addEventListener("click", () => {
      $("gc-code").value = randomCode("SV-");
    });

    $("single-add-form").addEventListener("submit", onAddSingleCode);
    $("global-add-form").addEventListener("submit", onAddGlobalCode);
    $("purge-used-btn").addEventListener("click", onPurgeUsedSingleCodes);

    document.querySelectorAll("[data-single-filter]").forEach((pill) => {
      pill.addEventListener("click", () => {
        singleFilter = pill.dataset.singleFilter;
        document.querySelectorAll("[data-single-filter]").forEach((p) => {
          p.classList.toggle("is-active", p === pill);
        });
        renderSingleCodesTable();
      });
    });

    $("single-codes-tbody").addEventListener("click", handleCodeTableClick);
    $("global-codes-tbody").addEventListener("click", handleCodeTableClick);

    $("gift-one-form").addEventListener("submit", onGiftOne);
    $("gift-all-form").addEventListener("submit", onGiftAll);

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", closeAllModals);
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) closeAllModals();
      });
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllModals();
    });
  }

  // ---------- Khởi chạy ----------
  async function init() {
    bindEvents();
    try {
      const ok = await verifyAdminSession();
      if (ok) {
        showApp(true);
        await loadActiveTab();
        return;
      }
    } catch (err) {
      $("login-error").textContent = friendlyErr(err);
    }
    showApp(false);
  }

  init();
})();
