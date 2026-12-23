import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore, initializeFirestore, collection, getDocs } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBJ5o1nNrK09KzK0S20mxQenn-MOS7ABDM",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "hfquimica-b53b8.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "hfquimica-b53b8",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "hfquimica-b53b8.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "602099951460",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:602099951460:web:aa8f5a4b95a4e02285bc71"
};

const isFirebaseConfigured = !!(
  firebaseConfig.apiKey && 
  firebaseConfig.apiKey !== "tu_api_key_aqui" &&
  firebaseConfig.apiKey.trim() !== ""
);

let db = null;
let storage = null;
let auth = null;

if (isFirebaseConfigured) {
  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    try {
      db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    } catch {
      db = getFirestore(app);
    }
    storage = getStorage(app);
    auth = getAuth(app);
  } catch (e) {
    console.error("Error initializing Firebase:", e);
  }
}

function parseFirestoreRestValue(val) {
  if (!val || typeof val !== "object") return undefined;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("nullValue" in val) return null;
  if ("timestampValue" in val) return val.timestampValue;
  if ("arrayValue" in val) {
    return (val.arrayValue?.values || []).map(parseFirestoreRestValue);
  }
  if ("mapValue" in val) {
    return Object.fromEntries(
      Object.entries(val.mapValue?.fields || {}).map(([k, v]) => [k, parseFirestoreRestValue(v)])
    );
  }
  return undefined;
}

/**
 * Fetches the `productos` collection by racing Firestore REST API against the
 * Firestore Web SDK so cold networks with slow WebChannel handshakes never stall.
 */
async function fetchProductsCollection() {
  if (!isFirebaseConfigured) return [];

  const fetchViaRest = async () => {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/(default)/documents/productos?pageSize=200&key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Firestore REST HTTP ${res.status}`);
    }
    const data = await res.json();
    return (data.documents || []).map((docObj) => {
      const parsed = {};
      for (const [k, v] of Object.entries(docObj.fields || {})) {
        parsed[k] = parseFirestoreRestValue(v);
      }
      return {
        id: docObj.name.split("/").pop(),
        ...parsed
      };
    });
  };

  const fetchViaSdk = async () => {
    if (!db) throw new Error("no-db");
    const snap = await getDocs(collection(db, "productos"));
    if (snap.metadata?.fromCache && snap.empty) {
      throw new Error("offline-empty-cache");
    }
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  };

  try {
    return await Promise.any([fetchViaRest(), fetchViaSdk()]);
  } catch (err) {
    console.error("Error fetching products from Firestore (REST + SDK):", err);
    return [];
  }
}

export { db, storage, auth, isFirebaseConfigured, firebaseConfig, fetchProductsCollection };
