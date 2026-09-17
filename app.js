// --- FIREBASE INITIALIZATION ---
const firebaseConfig = { 
  apiKey: "AIzaSyDrunNMBSY93Gl4ZchQon3Qchvmc_MmXIA", 
  authDomain: "leagueone-e859a.firebaseapp.com", 
  projectId: "leagueone-e859a", 
  storageBucket: "leagueone-e859a.firebasestorage.app", 
  messagingSenderId: "999460521151", 
  appId: "1:999460521151:web:6a71a7dde4b603df56320a", 
  measurementId: "G-4CKKFBZQZ6" 
};

// Use compat mode for simpler migration from legacy scripts
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const storage = firebase.storage();

// --- THEME MANAGEMENT ---
const THEME_KEY = 'leagueon_theme';

function initTheme() {
  const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  const html = document.documentElement;
  if (theme === 'dark') {
    html.classList.add('dark');
  } else {
    html.classList.remove('dark');
  }
  localStorage.setItem(THEME_KEY, theme);
  updateThemeUI(theme);
}

function updateThemeUI(theme) {
  const buttons = document.querySelectorAll('.theme-toggle-btn');
  buttons.forEach(btn => {
    const icon = btn.querySelector('.material-symbols-outlined');
    if (icon) {
      // If dark mode is active, show the sun (light_mode)
      // If light mode is active, show the moon (dark_mode)
      if (theme === 'dark') {
        icon.textContent = 'light_mode';
        icon.style.fontVariationSettings = "'FILL' 0";
      } else {
        icon.textContent = 'dark_mode';
        icon.style.fontVariationSettings = "'FILL' 1"; // Fill the moon for better visibility
      }
    }
  });
}

function toggleTheme() {
  console.log('Toggle Theme clicked');
  try {
    const current = localStorage.getItem(THEME_KEY) || (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    const newTheme = current === 'light' ? 'dark' : 'light';
    console.log('Switching from', current, 'to', newTheme);
    applyTheme(newTheme);
  } catch (e) {
    console.error('Theme toggle failed:', e);
    // Fallback if localStorage is blocked
    const isDark = document.documentElement.classList.toggle('dark');
    updateThemeUI(isDark ? 'dark' : 'light');
  }
}

// Ensure functions are global
window.toggleTheme = toggleTheme;
window.applyTheme = applyTheme;
window.initTheme = initTheme;

// --- STATE MANAGEMENT (SYNCED WITH FIRESTORE) ---
let state = {
  tournaments: []
};

// Listen for real-time updates from Firestore
function startSync(onUpdate) {
  db.collection('tournaments').onSnapshot((snapshot) => {
    state.tournaments = snapshot.docs.map(doc => ({
      docId: doc.id,
      ...doc.data()
    }));
    
    // Sort to keep order consistent
    state.tournaments.sort((a, b) => a.id.localeCompare(b.id));

    // Ensure we have an active tournament
    if (state.tournaments.length > 0 && !state.tournaments.some(t => t.active)) {
      state.tournaments[0].active = true;
    }
    
    if (onUpdate) onUpdate();
  }, (error) => {
    console.error("Firestore sync error:", error);
  });
}

function getActiveTournament() {
  return state.tournaments.find(t => t.active) || state.tournaments[0] || { teams: [], fixtures: [], news: [] };
}

async function selectTournament(id) {
  const batch = db.batch();
  state.tournaments.forEach(t => {
    const ref = db.collection('tournaments').doc(t.docId);
    batch.update(ref, { active: t.id === id });
  });
  await batch.commit();
}

async function createTournament(name) {
  const newTournament = {
    id: 't_' + Date.now(),
    name: name,
    active: true,
    teams: [],
    fixtures: [],
    liveMatch: null,
    news: [{
      id: Date.now(),
      title: `${name.toUpperCase()} KICKS OFF!`,
      content: `A new era of competition begins as ${name} is officially established.`,
      type: 'announcement',
      timestamp: new Date().toISOString(),
      image: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?auto=format&fit=crop&q=80&w=400'
    }]
  };

  const snapshot = await db.collection('tournaments').where('active', '==', true).get();
  const batch = db.batch();
  snapshot.forEach(doc => batch.update(doc.ref, { active: false }));
  
  const newRef = db.collection('tournaments').doc();
  batch.set(newRef, newTournament);
  await batch.commit();
  return newTournament;
}

async function deleteTournament(id) {
  const tournament = state.tournaments.find(t => t.id === id);
  if (tournament && tournament.docId) {
    await db.collection('tournaments').doc(tournament.docId).delete();
  }
}

async function updateTournamentData(tournament) {
  if (!tournament || !tournament.docId) return;
  const { docId, ...data } = tournament;
  await db.collection('tournaments').doc(docId).update(data);
}

// Compatibility layer for legacy logic
async function saveState() {
  const active = getActiveTournament();
  await updateTournamentData(active);
}

function addNewsEvent(tournament, title, content, type = 'update', image = null) {
  if (!tournament.news) tournament.news = [];
  tournament.news.unshift({
    id: Date.now(),
    title: title.toUpperCase(),
    content: content,
    type: type,
    timestamp: new Date().toISOString(),
    image: image || getRandomNewsImage(type)
  });
  if (tournament.news.length > 10) tournament.news.pop();
  updateTournamentData(tournament);
}

function getRandomNewsImage(type) {
  const images = {
    result: ['https://images.unsplash.com/photo-1574629810360-7efbbe195018?auto=format&fit=crop&q=80&w=400'],
    announcement: ['https://images.unsplash.com/photo-1508098682722-e99c43a406b2?auto=format&fit=crop&q=80&w=400'],
    update: ['https://images.unsplash.com/photo-1551288049-bbbda5366392?auto=format&fit=crop&q=80&w=400']
  };
  const category = images[type] || images.update;
  return category[Math.floor(Math.random() * category.length)];
}

function getSortedTeams(tournament) {
  const t = tournament || getActiveTournament();
  if (!t || !t.teams) return [];
  return [...t.teams].sort((a, b) => b.pts - a.pts || (b.gs - b.gc) - (a.gs - a.gc));
}

// --- FIREBASE STORAGE UPLOAD ---
async function uploadToFirebase(base64Data, path) {
  if (window.location.protocol === 'file:') {
    const error = new Error('Firebase Storage does not support the "file://" protocol. Please use a local server (like Live Server) to test uploads.');
    console.error(error);
    throw error;
  }
  try {
    const ref = storage.ref().child(path);
    
    // Create a timeout promise
    const timeout = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Upload timed out. Please check your connection.')), 30000)
    );

    // Race the upload against the timeout
    console.log(`Uploading to: ${path}...`);
    const uploadTask = ref.putString(base64Data, 'data_url');
    
    // Wait for upload to complete
    await Promise.race([uploadTask, timeout]);
    
    console.log('Upload task complete, getting download URL...');
    const url = await Promise.race([ref.getDownloadURL(), timeout]);
    
    return url;
  } catch (error) {
    console.error("Firebase upload error:", error);
    throw error;
  }
}
