// =========================================================================
// 1. TEMPEL FIREBASE CONFIG KAMU DI SINI (DARI FIREBASE CONSOLE)
// =========================================================================
const firebaseConfig = {
  apiKey: "PASTE_API_KEY_KAMU_DI_SINI",
  authDomain: "PROJECT_ID.firebaseapp.com",
  projectId: "PROJECT_ID",
  storageBucket: "PROJECT_ID.appspot.com",
  messagingSenderId: "SENDER_ID",
  appId: "APP_ID"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// Pastikan sesi login ibu kantin tersimpan permanen di browser HP meskipun di-refresh
auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);

// Domain internal untuk mengonversi username stan menjadi format email Firebase Auth
const INTERNAL_DOMAIN = "@kantin.sekolah";

// State Aplikasi
let currentStall = null;
let sellerProfile = null;
let cart = []; // { id, name, price, qty, stallId, stallName }
let compressedBase64Image = "";
let unsubscribeMenu = null;
let unsubscribeSellerOrders = null;
let unsubscribeSellerMenus = null;

// =========================================================================
// 2. INISIALISASI & AUTENTIKASI PENJUAL
// =========================================================================
window.addEventListener("DOMContentLoaded", () => {
  loadStalls();
  updateMyOrderBadge();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});

// Pantau status login otomatis saat halaman dibuka / di-refresh
auth.onAuthStateChanged(async (user) => {
  const btnPortal = document.getElementById("btnSellerPortal");
  if (user) {
    // Ambil profil stan berdasarkan UID akun yang login
    const doc = await db.collection("stalls").doc(user.uid).get();
    if (doc.exists) {
      sellerProfile = { id: doc.id, ...doc.data() };
      btnPortal.textContent = "Dashboard Stan";
      // Jika sedang di modal login, tutup & arahkan ke dashboard
      closeModal("loginModal");
    } else {
      alert("Akun ini belum dihubungkan ke data stan di Firestore.");
      await auth.signOut();
    }
  } else {
    sellerProfile = null;
    btnPortal.textContent = "Login Penjual";
    if (!document.getElementById("viewDashboard").classList.contains("hidden")) {
      showHome();
    }
  }
});

function handleSellerButton() {
  if (sellerProfile) {
    openSellerDashboard();
  } else {
    document.getElementById("loginError").classList.add("hidden");
    document.getElementById("loginModal").classList.remove("hidden");
  }
}

async function loginSeller(e) {
  e.preventDefault();
  const rawUser = document.getElementById("loginUsername").value.trim().toLowerCase();
  const password = document.getElementById("loginPassword").value;
  const errEl = document.getElementById("loginError");
  const btn = document.getElementById("btnLoginSubmit");

  errEl.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Memeriksa...";

  try {
    const emailFormat = rawUser.includes("@") ? rawUser : `${rawUser}${INTERNAL_DOMAIN}`;
    const cred = await auth.signInWithEmailAndPassword(emailFormat, password);
    const doc = await db.collection("stalls").doc(cred.user.uid).get();
    if (!doc.exists) throw new Error("Data stan tidak ditemukan di database.");
    sellerProfile = { id: doc.id, ...doc.data() };
    closeModal("loginModal");
    openSellerDashboard();
  } catch (err) {
    errEl.textContent = "Username atau password salah.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk ke Dashboard";
  }
}

async function logoutSeller() {
  if (unsubscribeSellerOrders) unsubscribeSellerOrders();
  if (unsubscribeSellerMenus) unsubscribeSellerMenus();
  await auth.signOut();
  showHome();
}

// =========================================================================
// 3. NAVIGASI HALAMAN SISWA (HOME & MENU STAN)
// =========================================================================
function hideAllViews() {
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
}

function showHome() {
  if (unsubscribeMenu) unsubscribeMenu();
  hideAllViews();
  document.getElementById("viewHome").classList.remove("hidden");
}

function loadStalls() {
  const grid = document.getElementById("stallGrid");
  db.collection("stalls").orderBy("orderIndex", "asc").onSnapshot((snap) => {
    if (snap.empty) {
      grid.innerHTML = `<div class="loading-box">Belum ada stan kantin yang terdaftar.</div>`;
      return;
    }
    grid.innerHTML = "";
    snap.forEach((doc) => {
      const s = doc.data();
      const card = document.createElement("div");
      card.className = "stall-card";
      card.innerHTML = `
        <div>
          <h3>${escapeHtml(s.stallName)}</h3>
          <p>${escapeHtml(s.description || "Aneka makanan & minuman segar")}</p>
        </div>
        <div class="stall-footer">
          <span class="status-pill ${s.isOpen !== false ? 'status-open' : 'status-closed'}">
            ${s.isOpen !== false ? 'Buka' : 'Tutup'}
          </span>
          <span>Lihat Menu &rarr;</span>
        </div>
      `;
      card.onclick = () => openStall(doc.id, s);
      grid.appendChild(card);
    });
  });
}

function openStall(stallId, stallData) {
  currentStall = { id: stallId, ...stallData };
  hideAllViews();
  document.getElementById("viewStall").classList.remove("hidden");
  document.getElementById("activeStallName").textContent = stallData.stallName;
  document.getElementById("activeStallDesc").textContent = stallData.description || "";

  const menuGrid = document.getElementById("menuGrid");
  menuGrid.innerHTML = `<div class="loading-box">Memuat menu...</div>`;

  if (unsubscribeMenu) unsubscribeMenu();
  unsubscribeMenu = db.collection("menus")
    .where("stallId", "==", stallId)
    .onSnapshot((snap) => {
      if (snap.empty) {
        menuGrid.innerHTML = `<div class="loading-box">Penjual belum menambahkan menu di stan ini.</div>`;
        return;
      }
      menuGrid.innerHTML = "";
      snap.forEach((doc) => {
        const m = doc.data();
        const available = m.available !== false && stallData.isOpen !== false;
        const card = document.createElement("div");
        card.className = `menu-card ${available ? "" : "sold-out"}`;
        card.innerHTML = `
          <img class="menu-img" src="${m.imageUrl}" alt="${escapeHtml(m.name)}" />
          <div class="menu-body">
            <div>
              <h4>${escapeHtml(m.name)}</h4>
              <p class="menu-desc">${escapeHtml(m.description || "")}</p>
            </div>
            <div class="menu-bottom">
              <span class="price">Rp ${Number(m.price).toLocaleString("id-ID")}</span>
              <button class="btn-add" ${available ? "" : "disabled"}>
                ${available ? "+ Tambah" : "Habis"}
              </button>
            </div>
          </div>
        `;
        if (available) {
          card.querySelector(".btn-add").onclick = () => addToCart({ id: doc.id, ...m });
        }
        menuGrid.appendChild(card);
      });
    });
}

// =========================================================================
// 4. KERANJANG & PRE-ORDER SISWA
// =========================================================================
function addToCart(item) {
  // Pastikan 1 transaksi hanya untuk 1 stan agar tidak membingungkan penjual
  if (cart.length > 0 && cart[0].stallId !== currentStall.id) {
    const confirmReset = confirm(
      `Keranjangmu masih berisi pesanan dari "${cart[0].stallName}". Ganti pesanan ke "${currentStall.stallName}"?`
    );
    if (!confirmReset) return;
    cart = [];
  }

  const existing = cart.find(c => c.id === item.id);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      id: item.id,
      name: item.name,
      price: Number(item.price),
      qty: 1,
      stallId: currentStall.id,
      stallName: currentStall.stallName
    });
  }
  renderFloatingCart();
}

function renderFloatingCart() {
  const bar = document.getElementById("floatingCart");
  if (cart.length === 0) {
    bar.classList.add("hidden");
    return;
  }
  const totalQty = cart.reduce((sum, i) => sum + i.qty, 0);
  const totalPrice = cart.reduce((sum, i) => sum + (i.price * i.qty), 0);

  document.getElementById("cartTotalQty").textContent = `${totalQty} Item`;
  document.getElementById("cartStallLabel").textContent = `dari ${cart[0].stallName}`;
  document.getElementById("cartTotalPrice").textContent = `Rp ${totalPrice.toLocaleString("id-ID")}`;
  bar.classList.remove("hidden");
}

function openCartModal() {
  const list = document.getElementById("cartItemsList");
  list.innerHTML = "";
  let total = 0;

  cart.forEach((item, idx) => {
    total += item.price * item.qty;
    const row = document.createElement("div");
    row.className = "cart-row";
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(item.name)}</strong>
        <div class="muted small-text">Rp ${item.price.toLocaleString("id-ID")} x ${item.qty}</div>
      </div>
      <div class="qty-ctrl">
        <button type="button" onclick="changeQty(${idx}, -1)">-</button>
        <span>${item.qty}</span>
        <button type="button" onclick="changeQty(${idx}, 1)">+</button>
      </div>
    `;
    list.appendChild(row);
  });

  document.getElementById("modalCartTotal").textContent = `Rp ${total.toLocaleString("id-ID")}`;
  document.getElementById("cartModal").classList.remove("hidden");
}

function changeQty(index, delta) {
  cart[index].qty += delta;
  if (cart[index].qty <= 0) cart.splice(index, 1);
  renderFloatingCart();
  if (cart.length === 0) {
    closeModal("cartModal");
  } else {
    openCartModal();
  }
}

async function submitOrder(e) {
  e.preventDefault();
  if (cart.length === 0) return;

  const btn = document.getElementById("btnSubmitOrder");
  btn.disabled = true;
  btn.textContent = "Mengirim Pesanan...";

  const orderCode = "KNT-" + Math.floor(100 + Math.random() * 900);
  const totalAmount = cart.reduce((sum, i) => sum + (i.price * i.qty), 0);

  const orderData = {
    orderCode,
    stallId: cart[0].stallId,
    stallName: cart[0].stallName,
    studentName: document.getElementById("studentName").value.trim(),
    studentClass: document.getElementById("studentClass").value.trim(),
    pickupTime: document.getElementById("pickupTime").value,
    note: document.getElementById("orderNote").value.trim(),
    items: cart.map(c => ({ name: c.name, price: c.price, qty: c.qty })),
    totalAmount,
    status: "Menunggu", // Menunggu -> Disiapkan -> Siap Diambil -> Selesai
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    const docRef = await db.collection("orders").add(orderData);
    saveOrderIdLocally(docRef.id);
    cart = [];
    renderFloatingCart();
    closeModal("cartModal");
    alert(`Pre-order berhasil dikirim!\nKode Pesanan kamu: ${orderCode}\nCek statusnya di tombol "Pesanan Saya".`);
    openMyOrders();
  } catch (err) {
    alert("Gagal mengirim pesanan: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Kirim Pre-Order Sekarang";
  }
}

function saveOrderIdLocally(orderId) {
  const saved = JSON.parse(localStorage.getItem("ekantin_my_orders") || "[]");
  saved.unshift(orderId);
  localStorage.setItem("ekantin_my_orders", JSON.stringify(saved.slice(0, 15)));
  updateMyOrderBadge();
}

function updateMyOrderBadge() {
  const saved = JSON.parse(localStorage.getItem("ekantin_my_orders") || "[]");
  const badge = document.getElementById("myOrderBadge");
  if (saved.length > 0) {
    badge.textContent = saved.length;
    badge.classList.remove("hidden");
  }
}

async function openMyOrders() {
  const modal = document.getElementById("myOrdersModal");
  const container = document.getElementById("myOrdersList");
  modal.classList.remove("hidden");

  const savedIds = JSON.parse(localStorage.getItem("ekantin_my_orders") || "[]");
  if (savedIds.length === 0) {
    container.innerHTML = `<p class="muted">Kamu belum memiliki riwayat pre-order di perangkat ini.</p>`;
    return;
  }

  container.innerHTML = `<p class="muted">Memuat status pesanan...</p>`;
  const docs = await Promise.all(savedIds.map(id => db.collection("orders").doc(id).get()));
  container.innerHTML = "";

  docs.forEach(doc => {
    if (!doc.exists) return;
    const o = doc.data();
    const itemsText = o.items.map(i => `${i.name} (${i.qty}x)`).join(", ");
    const card = document.createElement("div");
    card.className = "order-card";
    card.innerHTML = `
      <div class="order-top">
        <span class="order-code">#${o.orderCode}</span>
        <span class="status-pill status-open">${o.status}</span>
      </div>
      <div class="order-items"><strong>${escapeHtml(o.stallName)}</strong>: ${escapeHtml(itemsText)}</div>
      <div class="order-meta">Ambil: ${o.pickupTime} • Total: Rp ${o.totalAmount.toLocaleString("id-ID")}</div>
    `;
    container.appendChild(card);
  });
}

// =========================================================================
// 5. DASHBOARD PENJUAL (KELOLA MENU + GAMBAR & PESANAN MASUK)
// =========================================================================
function openSellerDashboard() {
  if (!sellerProfile) return;
  hideAllViews();
  document.getElementById("viewDashboard").classList.remove("hidden");
  document.getElementById("dashStallName").textContent = sellerProfile.stallName;
  document.getElementById("dashOwnerInfo").textContent = `Penjual: ${sellerProfile.ownerName || sellerProfile.username}`;

  listenSellerOrders();
  listenSellerMenus();
}

function switchDashTab(tabName, btnEl) {
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  btnEl.classList.add("active");
  document.getElementById("dashOrdersTab").classList.toggle("hidden", tabName !== "orders");
  document.getElementById("dashMenusTab").classList.toggle("hidden", tabName !== "menus");
}

function listenSellerOrders() {
  if (unsubscribeSellerOrders) unsubscribeSellerOrders();
  const listEl = document.getElementById("sellerOrdersList");

  unsubscribeSellerOrders = db.collection("orders")
    .where("stallId", "==", sellerProfile.id)
    .onSnapshot((snap) => {
      const orders = [];
      snap.forEach(d => orders.push({ id: d.id, ...d.data() }));
      // Urutkan terbaru di atas
      orders.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

      const activeCount = orders.filter(o => o.status !== "Selesai").length;
      document.getElementById("incomingCount").textContent = activeCount;

      if (orders.length === 0) {
        listEl.innerHTML = `<div class="loading-box">Belum ada pesanan masuk untuk stan ini.</div>`;
        return;
      }

      listEl.innerHTML = "";
      orders.forEach(o => {
        const itemsHtml = o.items.map(i => `• ${escapeHtml(i.name)} <b>(${i.qty}x)</b>`).join("<br>");
        const card = document.createElement("div");
        card.className = "order-card";
        card.innerHTML = `
          <div class="order-top">
            <span class="order-code">#${o.orderCode} — ${escapeHtml(o.studentName)} (${escapeHtml(o.studentClass)})</span>
            <span class="status-pill status-open">${o.status}</span>
          </div>
          <div class="order-items">${itemsHtml}</div>
          <div class="order-meta">
            Ambil: <b>${o.pickupTime}</b> • Total: <b>Rp ${o.totalAmount.toLocaleString("id-ID")}</b>
            ${o.note ? `<br>Catatan: <i>"${escapeHtml(o.note)}"</i>` : ""}
          </div>
          <div class="order-actions">
            <button class="btn-sm btn-stock-no" onclick="updateOrderStatus('${o.id}', 'Sedang Disiapkan')">1. Proses</button>
            <button class="btn-sm btn-stock-ok" onclick="updateOrderStatus('${o.id}', 'Siap Diambil')">2. Siap Diambil</button>
            <button class="btn-sm btn-primary" onclick="updateOrderStatus('${o.id}', 'Selesai')">3. Selesai / Lunas</button>
          </div>
        `;
        listEl.appendChild(card);
      });
    });
}

async function updateOrderStatus(orderId, newStatus) {
  await db.collection("orders").doc(orderId).update({ status: newStatus });
}

// Kompresi gambar otomatis di browser sebelum masuk ke Firestore
function previewMenuImage(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const MAX_WIDTH = 420;
      const scale = Math.min(1, MAX_WIDTH / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;

      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      compressedBase64Image = canvas.toDataURL("image/jpeg", 0.72);

      const preview = document.getElementById("imagePreview");
      preview.src = compressedBase64Image;
      preview.classList.remove("hidden");
    };
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
}

async function submitNewMenu(e) {
  e.preventDefault();
  if (!compressedBase64Image) {
    alert("Pilih foto makanan terlebih dahulu.");
    return;
  }

  const btn = document.getElementById("btnSaveMenu");
  btn.disabled = true;
  btn.textContent = "Menyimpan Menu...";

  try {
    await db.collection("menus").add({
      stallId: sellerProfile.id,
      stallName: sellerProfile.stallName,
      name: document.getElementById("menuName").value.trim(),
      price: Number(document.getElementById("menuPrice").value),
      description: document.getElementById("menuDesc").value.trim(),
      imageUrl: compressedBase64Image,
      available: true,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    document.getElementById("addMenuForm").reset();
    document.getElementById("imagePreview").classList.add("hidden");
    compressedBase64Image = "";
    alert("Menu berhasil ditambahkan!");
  } catch (err) {
    alert("Gagal menyimpan menu: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Simpan ke Daftar Menu";
  }
}

function listenSellerMenus() {
  if (unsubscribeSellerMenus) unsubscribeSellerMenus();
  const listEl = document.getElementById("sellerMenuList");

  unsubscribeSellerMenus = db.collection("menus")
    .where("stallId", "==", sellerProfile.id)
    .onSnapshot((snap) => {
      if (snap.empty) {
        listEl.innerHTML = `<p class="muted">Belum ada menu yang ditambahkan.</p>`;
        return;
      }
      listEl.innerHTML = "";
      snap.forEach(doc => {
        const m = doc.data();
        const isAvail = m.available !== false;
        const row = document.createElement("div");
        row.className = "seller-menu-item";
        row.innerHTML = `
          <img src="${m.imageUrl}" alt="${escapeHtml(m.name)}" />
          <div class="seller-menu-info">
            <strong>${escapeHtml(m.name)}</strong>
            <div class="muted small-text">Rp ${Number(m.price).toLocaleString("id-ID")} • ${isAvail ? "Tersedia" : "Habis"}</div>
          </div>
          <div class="seller-menu-actions">
            <button class="btn-sm ${isAvail ? 'btn-stock-no' : 'btn-stock-ok'}" onclick="toggleMenuStock('${doc.id}', ${!isAvail})">
              ${isAvail ? "Tandai Habis" : "Tandai Tersedia"}
            </button>
            <button class="btn-sm btn-danger" onclick="deleteMenu('${doc.id}')">Hapus</button>
          </div>
        `;
        listEl.appendChild(row);
      });
    });
}

async function toggleMenuStock(menuId, status) {
  await db.collection("menus").doc(menuId).update({ available: status });
}

async function deleteMenu(menuId) {
  if (confirm("Yakin ingin menghapus menu ini permanen?")) {
    await db.collection("menus").doc(menuId).delete();
  }
}

// =========================================================================
// 6. UTILITIES
// =========================================================================
function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function escapeHtml(str) {
  if (!str) return "";
  return str.replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}
