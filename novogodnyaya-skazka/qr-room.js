"use strict";
(() => {
  const lifetime = 2 * 60 * 60 * 1000;
  const roomButton = el("room");
  const dialog = el("room-dialog");
  const roomInfo = el("room-info");
  const stopButton = el("stop-room");
  const pending = new WeakMap();
  let connection;
  let activeRoom;
  let participantRoom;
  let participantNotice;

  function makeId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function withTimeout(operation, milliseconds = 15000) {
    let timer;
    try {
      return await Promise.race([
        operation,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), milliseconds);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function connect() {
    if (!connection) {
      connection = (async () => {
        const base = "https://www.gstatic.com/firebasejs/13.4.0/";
        const [appSdk, authSdk, sdk] = await Promise.all([
          "firebase-app.js", "firebase-auth.js", "firebase-database.js"
        ].map(name => import(base + name)));
        const config = {
          apiKey: "AIzaSyByRolcuo91-n57VotZR7CQNYJuPPTZkXU",
          authDomain: "klassigra-live.firebaseapp.com",
          databaseURL: "https://klassigra-live-default-rtdb.europe-west1.firebasedatabase.app",
          projectId: "klassigra-live",
          appId: "1:263791580207:web:280c2501832ddeb13022da"
        };
        const app = appSdk.getApps().length ? appSdk.getApp() : appSdk.initializeApp(config);
        const auth = authSdk.getAuth(app);
        await auth.authStateReady();
        await authSdk.setPersistence(auth, authSdk.inMemoryPersistence);
        const user = auth.currentUser || (await authSdk.signInAnonymously(auth)).user;
        return { sdk, db: sdk.getDatabase(app), uid: user.uid };
      })().catch(error => {
        connection = undefined;
        throw error;
      });
    }
    return withTimeout(connection);
  }

  function showQr(id) {
    const url = new URL(location.href);
    url.search = "";
    url.hash = new URLSearchParams({ room: id });
    const link = el("pair-url");
    link.href = url.href;
    link.textContent = url.href;
    const code = qrcodegen.QrCode.encodeText(url.href, qrcodegen.QrCode.Ecc.MEDIUM);
    const canvas = el("pair-qr");
    const scale = 6, margin = 4;
    canvas.width = canvas.height = (code.size + 2 * margin) * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111";
    for (let y = 0; y < code.size; y++) {
      for (let x = 0; x < code.size; x++) {
        if (code.getModule(x, y)) {
          ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
        }
      }
    }
  }

  function forgetRoom(session, message) {
    if (activeRoom !== session) return;
    activeRoom = undefined;
    session.stopQueue?.();
    session.stopMeta?.();
    clearTimeout(session.expiration);
    clearTimeout(session.retry);
    el("room-code").hidden = true;
    el("pair-url").removeAttribute("href");
    el("pair-url").textContent = "";
    roomButton.textContent = "Подключить телефон";
    roomInfo.textContent = message;
  }

  async function place(session, item, id) {
    if (heroes.some(hero => hero.record.submissionId === id)) return "shown";
    if (!Object.hasOwn(characters, item.character)) return "error";
    if (heroes.length >= limit) return "full";
    try {
      await prepareArtwork(item.character);
      const character = characters[item.character];
      const image = await loadImage(item.image);
      if (activeRoom !== session) return "error";
      if (image.width !== character.bounds.width || image.height !== character.bounds.height) return "error";
      if (heroes.length >= limit) return "full";
      heroes.push({
        record: {
          character: item.character, template: character.template, texture: item.image,
          cutout: true, submissionId: id
        },
        image: maskDrawing(image, character, true),
        danceUntil: 0
      });
      refreshScene();
      persistScene();
      return "shown";
    } catch {
      return "error";
    }
  }

  async function processQueue(session) {
    if (activeRoom !== session || session.processing || !session.items.size) return;
    clearTimeout(session.retry);
    session.retry = undefined;
    session.processing = true;
    const { sdk, queue } = session;
    try {
      for (const [id, item] of session.items) {
        if (activeRoom !== session) return;
        if (restoringScene) {
          session.retry = setTimeout(() => processQueue(session), 250);
          return;
        }
        const result = session.receipts.get(id) || await place(session, item, id);
        if (activeRoom !== session) return;
        session.receipts.set(id, result);
        await sdk.update(sdk.child(queue, id), { result, image: null });
        session.items.delete(id);
        session.receipts.delete(id);
      }
      roomInfo.textContent = "Комната открыта. Сканируйте QR-код телефоном.";
    } catch {
      if (activeRoom === session) {
        roomInfo.textContent = "Не удалось подтвердить рисунок. Повторяю…";
        session.retry = setTimeout(() => processQueue(session), 1500);
      }
    } finally {
      session.processing = false;
      if (!session.retry && session.items.size && activeRoom === session) processQueue(session);
    }
  }

  async function startRoom() {
    const { sdk, db, uid } = await connect();
    await loadLocalScript("qrcodegen.js");
    const id = makeId();
    const room = sdk.ref(db, "rooms/" + id);
    const meta = sdk.child(room, "meta");
    const queue = sdk.child(room, "queue");
    const cleanup = sdk.onDisconnect(room);
    try {
      await withTimeout(sdk.set(meta, { owner: uid, createdAt: sdk.serverTimestamp() }));
      await withTimeout(cleanup.remove());
    } catch (error) {
      sdk.remove(room).catch(() => {});
      throw error;
    }

    const session = { sdk, id, room, queue, items: new Map(), receipts: new Map() };
    activeRoom = session;
    const query = sdk.query(queue, sdk.orderByChild("result"), sdk.equalTo("pending"), sdk.limitToFirst(24));
    session.stopQueue = sdk.onValue(query, snapshot => {
      const next = new Map();
      snapshot.forEach(child => next.set(child.key, child.val()));
      session.items = next;
      processQueue(session);
    }, () => forgetRoom(session, "Комната недоступна. Нажмите «Подключить телефон» для нового QR-кода."));
    session.stopMeta = sdk.onValue(meta, snapshot => {
      if (!snapshot.exists()) forgetRoom(session, "Комната закрыта. Откройте новую, чтобы получить QR-код.");
    }, () => forgetRoom(session, "Комната закрыта. Откройте новую, чтобы получить QR-код."));
    session.expiration = setTimeout(() => {
      sdk.remove(room).catch(() => {});
      forgetRoom(session, "Два часа прошли. Откройте новую комнату для продолжения.");
    }, lifetime);
    return session;
  }

  roomButton.onclick = async () => {
    dialog.showModal();
    roomInfo.textContent = "Подключаюсь…";
    roomButton.disabled = true;
    try {
      const session = activeRoom || await startRoom();
      if (activeRoom !== session) throw new Error("closed");
      showQr(session.id);
      el("room-code").hidden = false;
      roomInfo.textContent = "Комната открыта на срок до двух часов. Сканируйте QR-код телефоном.";
      roomButton.textContent = "Телефон · QR открыт";
    } catch {
      roomInfo.textContent = "Не удалось открыть комнату. Проверьте интернет и попробуйте ещё раз.";
    } finally {
      roomButton.disabled = false;
    }
  };

  stopButton.onclick = async () => {
    const session = activeRoom;
    if (!session) return;
    stopButton.disabled = true;
    try {
      await withTimeout(session.sdk.remove(session.room));
      forgetRoom(session, "Комната закрыта.");
      dialog.close();
    } catch {
      roomInfo.textContent = "Не удалось закрыть комнату. Проверьте интернет и повторите.";
    } finally {
      stopButton.disabled = false;
    }
  };

  function updatePhoneRoom(ready, message) {
    phoneReady = ready;
    el("room-note").textContent = message;
    refreshScene();
  }

  async function enterRoom() {
    const valid = /^[a-f0-9]{32}$/.test(requestedRoom);
    if (!valid) {
      updatePhoneRoom(false, "Откройте QR-код с компьютера.");
      return;
    }
    updatePhoneRoom(false, "Подключаюсь к сцене…");
    try {
      const { sdk, db, uid } = await connect();
      const room = sdk.ref(db, "rooms/" + requestedRoom);
      const meta = sdk.child(room, "meta");
      if (!(await withTimeout(sdk.get(meta))).exists()) throw new Error("closed");
      participantRoom = { sdk, room, uid };
      updatePhoneRoom(true, "Телефон подключён к сцене.");
      participantNotice = sdk.onValue(meta, snapshot => {
        if (!snapshot.exists()) closePhoneRoom();
      }, closePhoneRoom);
      participantRoom.expiration = setTimeout(closePhoneRoom, lifetime);
    } catch {
      closePhoneRoom();
    }
  }

  function closePhoneRoom() {
    clearTimeout(participantRoom?.expiration);
    participantNotice?.();
    participantRoom = undefined;
    updatePhoneRoom(false, "Комната недоступна. Отсканируйте новый QR-код.");
  }

  function waitForReceipt(sdk, ref) {
    let unsubscribe;
    const result = new Promise((resolve, reject) => {
      unsubscribe = sdk.onValue(ref, snapshot => {
        const item = snapshot.val();
        if (item && item.result !== "pending") resolve(item.result);
      }, reject);
    });
    return withTimeout(result, 25000).finally(() => unsubscribe?.());
  }

  window.sendPhoneDrawing = async () => {
    if (!participantRoom) return;
    const { sdk, room, uid } = participantRoom;
    const draft = scan;
    const character = selector.value;
    phoneBusy = true;
    refreshScene();
    status.textContent = "Передаю рисунок…";
    try {
      let id = pending.get(draft);
      if (!id) {
        id = makeId();
        pending.set(draft, id);
      }
      const entry = sdk.child(room, "queue/" + id);
      if (!(await withTimeout(sdk.get(entry))).exists()) {
        const image = sceneTexture(draft.image);
        if (image.length > 350000) {
          status.textContent = "Рисунок слишком большой. Сфотографируйте лист ещё раз.";
          return;
        }
        await withTimeout(sdk.set(entry, { sender: uid, character, image, result: "pending" }));
      }
      const result = await waitForReceipt(sdk, entry);
      const messages = {
        shown: "Герой уже на сцене!",
        full: "На сцене нет места.",
        error: "Рисунок не распознан."
      };
      if (scan === draft) status.textContent = messages[result] || "Проверьте сцену.";
      if (result !== "shown") pending.delete(draft);
    } catch {
      if (scan === draft) {
        status.textContent = "Рисунок не подтверждён. Проверьте интернет и повторите отправку.";
      }
    } finally {
      phoneBusy = false;
      refreshScene();
    }
  };

  if (participant) enterRoom();
})();
