let currentTrip = null;
let lastFinishedTrip = null;
let drivers = [];
let orders = [];
let activeTrips = {}; // driverId -> trip object
// Boshida importlar
import fs from "fs";
import express from "express";
import cors from "cors";

const app = express();
//app.use(express.static("../frontend"));

app.use(cors());
app.use(express.json()); // JSON body ni o‘qish uchun
app.get("/api/ping", (req, res) => {
  res.json({ success: true, time: Date.now() });
});

// ⚡ BU YERGA SAFAR ENDPOINTLARINI QO‘SHASIZ


// ==================== SAFARNI YAKUNLASH (XAMYON BILAN) ====================
app.post("/api/trip", (req, res) => {
  const { driverId, price, passengerId } = req.body;
  
   // 🔥 NARXNI 100 GA YAXLITLASH (yuqoriga)
  const rawPrice = parseInt(price);
  const roundedPrice = Math.ceil(rawPrice / 100) * 100;

 // 🔥 YANGI: 12% KOMISSIYA HISOBLASH VA O'TKAZISH
  const commissionRate = 0.12; // 12%
  const commissionAmount = Math.floor(roundedPrice * commissionRate);
  
   // 🔥 AJRATILADIGAN BONUSLAR:
  // 12% ning 3/12 qismi → haydovchiga
  // 12% ning 3/12 qismi → yo‘lovchiga
  // 12% ning 6/12 qismi → adminga qoladi
  const driverBonus  = Math.floor(commissionAmount * (3 / 12));
  const passengerBonus = Math.floor(commissionAmount * (3 / 12));
  const adminNet      = commissionAmount - driverBonus - passengerBonus;
  
  // users.json ni o'qish
  let usersDB = JSON.parse(fs.readFileSync("./users.json"));
  
  // Haydovchini topish va balansdan ayirish
  const driver = usersDB.users.find(u => u.id == driverId);
  let balanceWentNegative = false;
  let finalBalance = 0;
  
   if (driver) {
    // 1. Komissiyani ayiramiz
    driver.balance = (driver.balance || 0) - commissionAmount;
    
    // 2. Haydovchiga bonus qaytaramiz
    driver.balance += driverBonus;
    
    finalBalance = driver.balance;
    
    // 🔥 MANFIY BALANS TEKSHIRUVI
    if (driver.balance < 0) {
      balanceWentNegative = true;
    }
  }

  // 3️⃣ Yo‘lovchiga bonus berish (agar passengerId mavjud bo‘lsa)
  if (passengerId) {
    const passenger = usersDB.users.find(u => u.id == passengerId);
    if (passenger) {
      passenger.balance = (passenger.balance || 0) + passengerBonus;
    }
  }
  
  // 4️⃣ Adminga qolgan komissiya
  const admin = usersDB.users.find(u => u.role === "admin");
  if (admin) {
    admin.balance = (admin.balance || 0) + adminNet;
  }
  
   // ========== YANGI: BONUSDAN REFERRERGA ULUSH ==========
  // Haydovchi bonusidan 1/3 → uning referreriga
  if (driver && driver.referrerId) {
    const driverReferrer = usersDB.users.find(u => u.id === driver.referrerId);
    if (driverReferrer) {
      const share = Math.floor(driverBonus * (1 / 3));
      driver.balance -= share;               // haydovchidan ayiramiz
      driverReferrer.balance = (driverReferrer.balance || 0) + share;
      console.log(`👤 Driver referrer ${driverReferrer.id} ga ${share} so'm o'tkazildi`);
	   finalBalance = driver.balance;
      if (driver.balance < 0) balanceWentNegative = true;
    }
  }

  // Yo'lovchi bonusidan 1/3 → uning referreriga
  if (passengerId) {
    const passenger = usersDB.users.find(u => u.id == passengerId);
    if (passenger && passenger.referrerId) {
      const passengerReferrer = usersDB.users.find(u => u.id === passenger.referrerId);
      if (passengerReferrer) {
        const share = Math.floor(passengerBonus * (1 / 3));
        passenger.balance -= share;           // yo'lovchidan ayiramiz
        passengerReferrer.balance = (passengerReferrer.balance || 0) + share;
        console.log(`👤 Passenger referrer ${passengerReferrer.id} ga ${share} so'm o'tkazildi`);
      }
    }
  }
  // ========== REFERRER ULUSH TUGADI ==========
  // users.json ga saqlash
  fs.writeFileSync("./users.json", JSON.stringify(usersDB, null, 2));

  // activeTrips dan o‘chirish
  if (driverId && activeTrips[driverId]) {
    delete activeTrips[driverId];
  }
  // Buyurtmani topamiz va "finished" qilamiz
  const orderIndex = orders.findIndex(o =>
  o.driverId == driverId && (o.status === "accepted" || o.status === "waiting" || o.status === "arrived")
  );

  if (orderIndex !== -1) {
    orders[orderIndex].status = "finished";
    orders[orderIndex].finishedAt = Date.now();
    orders[orderIndex].finalPrice = roundedPrice;
	delete orders[orderIndex].driverName;
    delete orders[orderIndex].driverPhone;
  }

  // Haydovchini bo'shatamiz
  const driverObj = drivers.find(d => d.id == driverId);
  if (driverObj) {
    driverObj.busy = false;
    driverObj.availableSince = Date.now();
  }
 // 🔥 AGAR BALANS MANFIY BO‘LSA — AVTOMATIK OFFLINE
  if (balanceWentNegative && driverObj) {
    driverObj.busy = true; // linyadan chiqariladi
    console.log(`🚫 Driver ${driverId} balansi manfiy (${finalBalance}) → AVTO OFFLINE`);
  }
 // trips.json ga saqlash
  const trip = {
    ...req.body,
    price: roundedPrice,
    originalPrice: rawPrice,
    commission: commissionAmount,
    driverBonus,
    passengerBonus,
    adminNet,
    commissionRate,
    status: "finished",
    endedAt: Date.now(),
    balanceWentNegative,
    finalBalance
  };
  try {
    let data = fs.existsSync("trips.json") ? JSON.parse(fs.readFileSync("trips.json", "utf-8")) : [];
    data.push(trip);
    fs.writeFileSync("trips.json", JSON.stringify(data, null, 2));
  } catch (e) {console.error("trips.json saqlashda xato:", e);}

  res.json({
    success: true,
    message: balanceWentNegative 
      ? "Safar yakunlandi. BALANSINGIZ MANFIY! Linyadan chiqarildingiz." 
      : "Safar yakunlandi. Komissiya bo‘lindi.",
    originalPrice: rawPrice,
    roundedPrice,
    commission: commissionAmount,
    driverBonus,
    passengerBonus,
    adminNet,
    driverNet: roundedPrice - commissionAmount + driverBonus,
    balanceWentNegative,   // ← frontend uchun
    finalBalance           // ← joriy balans
  });
});




// ==================== BUYURTMA YARATISH (ENG MUHIM O‘ZGARISH) ====================
app.post("/api/order", (req, res) => {
 const { lat, lng, passengerId } = req.body;   // ← YANGI: passengerId qabul qilamiz
 
  if (!passengerId) {
    return res.json({ success: false, error: "passengerId kerak" });
  }

  // Yo‘lovchi ma'lumotlarini users.json dan o‘qiymiz
  const usersDB = JSON.parse(fs.readFileSync("./users.json"));
  const passenger = usersDB.users.find(u => u.id == passengerId);
  if (!passenger) {
    return res.json({ success: false, error: "Yo‘lovchi topilmadi" });
  }

  // 🔥 YANGI FILTR — busy bo‘lmagan VA "waiting" buyurtmasi yo‘q haydovchilar
  const eligibleDrivers = drivers.filter(driver => {
    if (driver.busy) return false;

    // Bu haydovchida hali qabul qilinmagan buyurtma bormi?
    const hasWaitingOrder = orders.some(o => 
      o.driverId === driver.id && o.status === "waiting"
    );
    return !hasWaitingOrder;
  });

  if (eligibleDrivers.length === 0) {
    return res.json({ success: false, error: "Hozircha bo‘sh haydovchi yo‘q" });
  }

  // Eng yaqin + eng uzoq vaqtdan beri kutgan haydovchini tanlash
  let minDist = Infinity;
  let bestDriver = null;

  eligibleDrivers.forEach(driver => {
    const d = distance(lat, lng, driver.lat, driver.lng);
    if (d < minDist) {
      minDist = d;
      bestDriver = driver;
    } else if (Math.abs(d - minDist) < 0.05) {
      // Teng masofada — eng uzoq kutganini tanlaymiz (navbat!)
      if (driver.availableSince < bestDriver.availableSince) {
        bestDriver = driver;
      }
    }
  });

  if (!bestDriver) {
    return res.json({ success: false, error: "Mos haydovchi topilmadi" });
  }

  const order = {
    id: Date.now(),
    lat,
    lng,
    driverId: bestDriver.id,
    status: "waiting",
    createdAt: Date.now(),
	 passengerId: passengerId,           // ← YANGI
    passengerPhone: passenger.phone     // ← YANGI: telefon raqam saqlanadi
  };

  orders.push(order);
  res.json({ success: true, orderId: order.id });
});



app.get("/api/trips", (req, res) => {
  let data = [];
  try {
    const fileContent = fs.readFileSync("trips.json", "utf-8");
    if (fileContent) {
      data = JSON.parse(fileContent);
    }
  } catch (err) {
    console.log("trips.json bo‘sh yoki topilmadi");
  }
  res.json(data);
});


app.get("/api/trip/current", (req, res) => {
  if (currentTrip) {
    return res.json(currentTrip);
  }
  res.json(null); // ❗ lastFinishedTrip ENDI QAYTMAYDI
});





app.post("/api/register", (req, res) => {
	 console.log("📥 REGISTER:", req.body);
 const { phone, password, role, referrerId, name } = req.body;  // ← name qo‘shildi

  if (!phone || !password || !role) {
  return res.json({
    success: false,
    error: "Ma'lumot yetarli emas"
  });
}

 // 🔥 TELEFON RAQAMIDAN ID YARATISH (+998 dan keyingi 9 raqam)
  const numericId = parseInt(phone.replace(/\D/g, '').slice(-9));

  const usersDB = JSON.parse(fs.readFileSync("./users.json"));

  // 🔥 YANGI: ID bo‘yicha tekshirish
  const existsById = usersDB.users.find(u => u.id === numericId);
  if (existsById) {
    return res.json({
      success: false,
      error: "Bu raqam allaqachon ro‘yxatdan o‘tgan"
    });
  }
  
 // 🔥 YANGI: Referrer ID tekshirish
  let referrer = null;
  if (referrerId) {
    referrer = usersDB.users.find(u => u.id === referrerId);
    if (!referrer) {
      return res.json({
        success: false,
        error: "Taklif qilgan foydalanuvchi topilmadi"
      });
    }
  }
  const user = {
    id: numericId,                    // 🔥 ASOSIY O‘ZGARISH
    phone,
    password, // hozircha oddiy (keyin shifrlaymiz)
    role,
	balance: 0,          // ← YANGI: xamyon
	referrerId: referrerId || null,  // 🔥 YANGI: Kim taklif qilgani
	name: name || null,                    // ← YANGI
    createdAt: new Date().toISOString()
  };

  usersDB.users.push(user);
  fs.writeFileSync("./users.json", JSON.stringify(usersDB, null, 2));

  // 🔥 YANGI: Referrer ma'lumotini ham qaytarish
  const response = {
    success: true,
    user: { 
      id: user.id, 
      phone, 
      role, 
      balance: 0,
      referrerId: user.referrerId,
	  name: user.name                       // ← qo‘shish mumkin (ixtiyoriy)
    }
  };

  // Agar referrer bo'lsa, uning ma'lumotini ham qo'shamiz
  if (referrer) {
    response.referrer = {
      id: referrer.id,
      phone: referrer.phone
    };
  }

  res.json(response);

});

app.post("/api/login", (req, res) => {
	 console.log("📥 LOGIN:", req.body);
  const { phone, password } = req.body;

  const usersDB = JSON.parse(fs.readFileSync("./users.json"));

  const user = usersDB.users.find(
    u => u.phone === phone && u.password === password
  );

 if (!user) {
  return res.json({
    success: false,
    error: "Telefon yoki parol xato"
  });
}
  const balance = user.balance || 0;
  const isNegative = user.role === "driver" && balance < 0;
  res.json({
    success: true,
    user: {
      id: user.id,
      phone: user.phone,
      role: user.role,
      balance: balance,
      referrerId: user.referrerId || null,
	  name: user.name || null                 // ← qo‘shish mumkin
    },
    // 🔥 YANGI
    warning: isNegative 
      ? `⚠️ Diqqat! Balansingiz manfiy (${balance} so‘m). Linyaga chiqa olmaysiz. Avval to‘ldiring.` 
      : null
  });
});

app.post("/api/trip/start", (req, res) => {
  const { driverId, status, ...tripData } = req.body;
  if (!driverId) return res.json({ success: false, error: "driverId kerak" });

  activeTrips[driverId] = {
    ...tripData,
    status: status || "running",   // ← kelgan statusni saqlaymiz
    startedAt: Date.now()
  };
  res.json({ success: true });
});

app.post("/api/trip/update", (req, res) => {
  const { driverId, ...tripData } = req.body;
  if (!driverId || !activeTrips[driverId]) {
    return res.json({ success: false });
  }

  activeTrips[driverId] = {
    ...activeTrips[driverId],
    ...tripData,
    updatedAt: Date.now()
  };
  res.json({ success: true });
});

app.get("/api/trip/driver/:driverId", (req, res) => {
  const { driverId } = req.params;
  const trip = activeTrips[driverId];
  res.json(trip || null);
});

app.post("/api/order/accept", (req, res) => {
  const driverId = Number(req.body.driverId); // 🔥 MUHIM

  const order = orders.find(
    o => o.driverId == driverId && o.status === "waiting"
  );

  if (!order) return res.json({ success: false });

  order.status = "accepted";
  const driver = drivers.find(d => d.id === driverId);
  if (driver) {
    driver.busy = true;
  }
  order.acceptedAt = Date.now();
  // 🔥 YANGI: haydovchi ismi va telefonini buyurtmaga yozamiz.
  // Yo'lovchi buni faqat qabul qilingandan keyin ko'radi.
  try {
    const usersDB = JSON.parse(fs.readFileSync("./users.json"));
    const driverUser = usersDB.users.find(u => u.id == driverId);
    order.driverName  = driverUser?.name  || null;
    order.driverPhone = driverUser?.phone || null;
  } catch (e) {
    console.error("Haydovchi ma'lumotini o‘qishda xato:", e);
    order.driverName  = null;
    order.driverPhone = null;
  }
  res.json({ success: true, orderId: order.id });
});

// ==================== HAYDOVCHI YETIB KELDI ====================
app.post("/api/order/arrived", (req, res) => {
  const { driverId, orderId } = req.body;

  if (!driverId || !orderId) {
    return res.json({ success: false, error: "driverId va orderId kerak" });
  }

  const order = orders.find(o => o.id == orderId && o.driverId == driverId);

  if (!order) {
    return res.json({ success: false, error: "Buyurtma topilmadi" });
  }

  // Statusni "arrived" qilamiz
  order.status = "arrived";
  order.arrivedAt = Date.now();

  console.log(`✅ Driver ${driverId} order ${orderId} ga yetib keldi`);

  res.json({ success: true });
});


let driverLocation = null;
app.post("/api/driver/location", (req, res) => {
  const { driverId, lat, lng } = req.body;
  let driver = drivers.find(d => d.id === driverId);

  if (!driver) {
    driver = {
      id: driverId,
      lat,
      lng,
      online: true,
      updatedAt: Date.now(),
      availableSince: Date.now(),   // 🔥 YANGI
      busy: false                   // 🔥 YANGI
    };
    drivers.push(driver);
  } else {
    driver.lat = lat;
    driver.lng = lng;
    driver.updatedAt = Date.now();
    // availableSince faqat bo‘sh bo‘lganda yangilanadi (quyida)
  }
  res.json({ success: true });
});
// Yo'lovchi o'z haydovchisini ko'rishi uchun yangi endpoint
app.get("/api/driver/location/:driverId", (req, res) => {
  const { driverId } = req.params;
  const driver = drivers.find(d => d.id == driverId);
  res.json(driver || null);
});


function distance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat/2)**2 +
    Math.cos(lat1*Math.PI/180) *
    Math.cos(lat2*Math.PI/180) *
    Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}


app.get("/api/order/driver/:driverId", (req, res) => {
  const { driverId } = req.params;

  // Ham 'waiting' (yangi), ham 'accepted' (qabul qilingan) buyurtmalarni qaytaramiz
  const order = orders.find(
    o => o.driverId == driverId && 
    (o.status === "waiting" || o.status === "accepted" || o.status === "arrived")
  );
  res.json(order || null);
});

app.get("/api/order/passenger/:orderId", (req, res) => {
  const { orderId } = req.params;

  const order = orders.find(o => o.id == orderId);
  res.json(order || null);
});
// ==================== LINYA BOSHQARISH ====================
app.post("/api/driver/online", (req, res) => {
  const { driverId } = req.body;
  
  // 🔥 BALANS TEKSHIRUVI
  const usersDB = JSON.parse(fs.readFileSync("./users.json"));
  const user = usersDB.users.find(u => u.id == driverId);
  
  if (!user) {
    return res.json({ success: false, error: "Foydalanuvchi topilmadi" });
  }
  
  const balance = user.balance || 0;
  if (balance < 0) {
    return res.json({ 
      success: false, 
      error: `Balansingiz manfiy (${balance} so‘m). Linyaga chiqa olmaysiz. Avval xamyoningizni to‘ldiring.` 
    });
  }
  
  const driver = drivers.find(d => d.id == driverId);
  if (driver) {
    driver.busy = false;
    driver.availableSince = Date.now();
    console.log(`✅ Haydovchi ${driverId} linyaga chiqdi → busy=false`);
  } else {
    // Agar hali drivers ro‘yxatida bo‘lmasa (birinchi marta)
    drivers.push({
      id: driverId,
      lat: 0,
      lng: 0,
      online: true,
      updatedAt: Date.now(),
      availableSince: Date.now(),
      busy: false
    });
  }
  
  res.json({ success: true });
});

app.post("/api/driver/offline", (req, res) => {
  const { driverId } = req.body;
  const driver = drivers.find(d => d.id == driverId);
  if (driver) {
    driver.busy = true;
    console.log(`🔴 Haydovchi ${driverId} linyadan chiqdi → busy=true`);
  }
  res.json({ success: true });
});

// ==================== HAYDOVCHI HISOBLAGAN MASOFA / NARX / ETA NI SAQLASH ====================
app.post("/api/order/pickup-info", (req, res) => {
  const { orderId, distance, eta, startPrice, freeWaitRemaining } = req.body;

  if (!orderId) {
    return res.json({ success: false, error: "orderId kerak" });
  }

  const order = orders.find(o => o.id == orderId);
  if (!order) {
    return res.json({ success: false, error: "Buyurtma topilmadi" });
  }

  if (distance !== undefined) order.pickupDistance = Number(distance);
  if (eta !== undefined)      order.pickupETA = Number(eta);
  if (startPrice !== undefined) order.startPrice = Number(startPrice);

  // 🔥 YANGI: bepul kutish qolgan vaqti
  if (freeWaitRemaining !== undefined) {
    order.freeWaitRemaining = Number(freeWaitRemaining);
  }

  res.json({ success: true });
});

app.post("/api/order/cancel", (req, res) => {
  const { orderId } = req.body;
  const order = orders.find(o => o.id == orderId);

  if (order) {
    const driver = drivers.find(d => d.id == order.driverId);
    if (driver) {
      driver.busy = false;
      driver.availableSince = Date.now();   // 🔥 Navbat oxiriga tashlash
      console.log(`🔄 Driver ${order.driverId} cancel qildi → navbat oxiriga tashlandi`);
    }

    order.status = "cancelled";
    order.cancelledAt = Date.now();
	delete order.driverName;
    delete order.driverPhone;

    // ========== 1. AVVAL NARXNI OLISH ==========
    let finalPrice = 0;
    let originalPrice = 0;

    if (order.driverId && activeTrips[order.driverId]?.price) {
      originalPrice = parseInt(activeTrips[order.driverId].price) || 0;
      finalPrice = Math.ceil(originalPrice / 100) * 100;
    }

    // ========== 2. KEYIN activeTrips ni tozalash ==========
    if (order.driverId && activeTrips[order.driverId]) {
      delete activeTrips[order.driverId];
    }

    // ========== 3. trips.json ga saqlash ==========
    const cancelledTrip = {
      orderId: order.id,
      driverId: order.driverId,
      passengerId: order.passengerId || null,
      status: "cancelled",
      cancelledAt: order.cancelledAt,
      lat: order.lat,
      lng: order.lng,
      originalPrice: originalPrice,
      price: finalPrice,
      reason: "driver_cancelled"
    };

    try {
      let data = fs.existsSync("trips.json")
        ? JSON.parse(fs.readFileSync("trips.json", "utf-8"))
        : [];
      data.push(cancelledTrip);
      fs.writeFileSync("trips.json", JSON.stringify(data, null, 2));
      console.log(`📝 Cancelled trip saqlandi: order ${order.id}, price: ${finalPrice}`);
    } catch (e) {
      console.error("trips.json saqlashda xato:", e);
    }
  }

  res.json({ success: true });
});
// Serverni ishga tushirish (Render uchun mos)
const PORT = process.env.PORT || 3000;

// 🔥 XAVFSIZ TOZALASH — yo‘lovchi 100% ko‘rib ulguradi
setInterval(() => {
  const minKeepTime = Date.now() - 60 * 1000; // 1 daqiqa oldin

  orders = orders.filter(order => {
    // Faqat "finished" bo‘lganlarni tekshiramiz
    if (order.status !== "finished") return true;           // active buyurtmalarni saqlaymiz
    if (!order.finishedAt) return true;                     // eski buyurtmalar
    return order.finishedAt > minKeepTime;                  // 1 daqiqadan yangi bo‘lsa — saqlaymiz
  });

  console.log(`🧹 Tozalash bajarildi. Qolgan buyurtmalar: ${orders.length}`);
}, 5 * 60 * 1000); // har 5 daqiqada

// ==================== BUYURTMA TIMEOUT + REASSIGN ======================
// (BU YERNI TO‘LIQ ALMASHTIRING — faqat reassignOrder o‘zgardi)

const ORDER_TIMEOUT_MS = 15000; // 15 sekund (o‘zingiz o‘zgartirishingiz mumkin)

function reassignOrder(order) {
  const oldDriverId = order.driverId;
  const oldDriver = drivers.find(d => d.id === oldDriverId);

  if (oldDriver) {
    // 🔥 ASOSIY O‘ZGARISH: Haydovchini LINYADAN CHIQArib yuboramiz!
    oldDriver.busy = true;                    // endi buyurtma ololmaydi
    // availableSince ni yangilamaymiz — chunki u offline holatda
    console.log(`🚫 TIMEOUT! Driver ${oldDriverId} buyurtma ${order.id} ni qabul qilmadi → AVTO OFFLINE (busy=true)`);
  }

  // Eski haydovchini bu buyurtma uchun ban qilamiz (oldingi kod)
  order.driverId = null;
  delete order.pickupDistance;   // 🔥 YANGI
  delete order.pickupETA;
  delete order.startPrice;
  delete order.driverName;     // 🔥 YANGI
  delete order.driverPhone;    // 🔥 YANGI

  const eligibleDrivers = drivers.filter(driver => {
    if (driver.busy || driver.id === oldDriverId) return false;
    const hasWaiting = orders.some(o =>
      o.id !== order.id && o.driverId === driver.id && o.status === "waiting"
    );
    return !hasWaiting;
  });

  if (eligibleDrivers.length === 0) {
    console.log(`❌ Buyurtma ${order.id} uchun boshqa haydovchi topilmadi`);
    return;
  }

  let minDist = Infinity;
  let bestDriver = null;
  eligibleDrivers.forEach(driver => {
    const d = distance(order.lat, order.lng, driver.lat, driver.lng);
    if (d < minDist ||
       (Math.abs(d - minDist) < 0.05 && driver.availableSince < (bestDriver?.availableSince || Infinity))) {
      minDist = d;
      bestDriver = driver;
    }
  });

  if (bestDriver) {
  order.driverId = bestDriver.id;
  order.createdAt = Date.now();   // 🔥 YANGI: yangi haydovchi uchun 15 soniya qayta boshlansin
  console.log(`✅ Buyurtma ${order.id} → yangi haydovchi ${bestDriver.id} ga o‘tkazildi`);
}
}

// Har 10 sekundda tekshirish (bu qism o‘zgarmasin)
setInterval(() => {
  const now = Date.now();
  for (let i = orders.length - 1; i >= 0; i--) {
    const order = orders[i];
    if (order.status === "waiting" && now - order.createdAt > ORDER_TIMEOUT_MS) {
      reassignOrder(order);
    }
  }
}, 10000);

console.log("🛡️ Order timeout tizimi yoqildi (15 sekund + avto offline)");

// ==================== XAMYON ENDPOINTLARI ====================
app.get("/api/wallet/:userId", (req, res) => {
  const { userId } = req.params;
  const usersDB = JSON.parse(fs.readFileSync("./users.json"));
  const user = usersDB.users.find(u => u.id == userId);
  if (!user) return res.json({ success: false, error: "Foydalanuvchi topilmadi" });
  res.json({ success: true, balance: user.balance || 0 });
});

// ==================== FOYDALANUVCHINI ID BO‘YICHA TOPISH (o‘tkazma uchun) ====================
app.get("/api/user/:id", (req, res) => {
  const { id } = req.params;
  try {
    const usersDB = JSON.parse(fs.readFileSync("./users.json"));
    const user = usersDB.users.find(u => u.id == id);
    if (!user) {
      return res.json({ success: false, error: "topilmadi" });
    }
    // Faqat xavfsiz ma'lumotlar (parol yo‘q)
    res.json({
      success: true,
      name: user.name || null,
      phone: user.phone || null,
      role: user.role || null
    });
  } catch (e) {
    res.json({ success: false, error: "Server xatosi" });
  }
});

// ==================== PUL O‘TKAZMA ====================
app.post("/api/wallet/transfer", (req, res) => {
  const { fromId, toId, amount } = req.body;

  // 1. Validatsiya
  if (!fromId || !toId || !amount) {
    return res.json({ success: false, error: "fromId, toId va amount majburiy" });
  }

  const numAmount = parseInt(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    return res.json({ success: false, error: "Summa to‘g‘ri emas (musbat butun son bo‘lishi kerak)" });
  }

  if (Number(fromId) === Number(toId)) {
    return res.json({ success: false, error: "O‘zingizga o‘tkaza olmaysiz" });
  }

  // 2. users.json ni o‘qish
  let usersDB;
  try {
    usersDB = JSON.parse(fs.readFileSync("./users.json"));
  } catch (e) {
    return res.json({ success: false, error: "Foydalanuvchilar bazasi o‘qilmadi" });
  }

  const fromUser = usersDB.users.find(u => u.id == fromId);
  const toUser   = usersDB.users.find(u => u.id == toId);

  if (!fromUser) {
    return res.json({ success: false, error: "Yuboruvchi topilmadi" });
  }
  if (!toUser) {
    return res.json({ success: false, error: "Qabul qiluvchi topilmadi" });
  }

  // 3. Balans tekshiruvi
  const fromBalance = fromUser.balance || 0;
  if (fromBalance < numAmount) {
    return res.json({
      success: false,
      error: `Yetarli mablag‘ yo‘q. Sizning balansingiz: ${fromBalance} so‘m`
    });
  }

  // 4. O‘tkazish
  fromUser.balance = fromBalance - numAmount;
  toUser.balance   = (toUser.balance || 0) + numAmount;

  // 5. Saqlash
  try {
    fs.writeFileSync("./users.json", JSON.stringify(usersDB, null, 2));
  } catch (e) {
    return res.json({ success: false, error: "Saqlashda xatolik" });
  }

  console.log(`💸 O‘tkazma: ${fromId} → ${toId} | ${numAmount} so‘m`);

  res.json({
    success: true,
    message: "O‘tkazma muvaffaqiyatli amalga oshirildi",
    fromBalance: fromUser.balance,
    toBalance: toUser.balance,
    amount: numAmount
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Backend running on port ${PORT}`);
});
