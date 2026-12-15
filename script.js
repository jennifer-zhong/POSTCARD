/* POSTMARK starter JavaScript
   Live integrations in this baseline:
   - Open-Meteo Geocoding API: city search -> coordinates
   - Open-Meteo Forecast API: current weather summary
   - OpenStreetMap tiles via Leaflet: interactive map
   Places are sample data until a Places provider/API key is connected.
*/
const $ = (selector) => document.querySelector(selector);

const state = {
  destination: null,
  places: [],
  activities: [],
  schedule: {},
  map: null,
  markers: [],
  postcardPhoto: null,
  postcards: []
};

const samplePlaces = [
  { name: "City landmark walk", category: "Sightseeing", description: "Explore a well-known landmark and the streets around it.", rating: 4.8, cost: 0, latOffset: 0.012, lonOffset: 0.008 },
  { name: "Local art museum", category: "Museum", description: "Spend a few hours with art, design, and local history.", rating: 4.6, cost: 18, latOffset: -0.008, lonOffset: 0.014 },
  { name: "Neighborhood food market", category: "Food & drink", description: "Try regional specialties and browse local vendors.", rating: 4.7, cost: 25, latOffset: 0.004, lonOffset: -0.012 },
  { name: "Botanical garden", category: "Outdoors", description: "A slower afternoon among gardens and green spaces.", rating: 4.5, cost: 12, latOffset: -0.014, lonOffset: -0.006 },
  { name: "Historic district", category: "Culture", description: "Discover architecture, independent shops, and cafés.", rating: 4.7, cost: 10, latOffset: 0.018, lonOffset: -0.016 },
  { name: "Riverside dinner spot", category: "Restaurant", description: "A relaxed dinner stop to round out the day.", rating: 4.4, cost: 45, latOffset: -0.018, lonOffset: 0.018 }
];

const destinationMatches = {
  culture: ["Rome", "Paris", "Athens"],
  food: ["Tokyo", "Mexico City", "Barcelona"],
  nature: ["Vancouver", "Reykjavik", "Denver"],
  relax: ["Lisbon", "San Diego", "Nice"],
  adventure: ["Queenstown", "Cape Town", "Banff"]
};

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function initMap() {
  if (!window.L || state.map) return;
  state.map = L.map("map").setView([48.8566, 2.3522], 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(state.map);
}

async function findDestination(city) {
  const message = $("#searchMessage");
  message.textContent = "Finding your destination...";
  try {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`);
    if (!response.ok) throw new Error("The location service is unavailable.");
    const data = await response.json();
    if (!data.results || !data.results.length) throw new Error("We couldn't find that place. Try a nearby city or a different spelling.");
    const result = data.results[0];
    state.destination = {
      name: result.name,
      country: result.country || "",
      latitude: result.latitude,
      longitude: result.longitude
    };
    $("#destinationTitle").textContent = `${state.destination.name}${state.destination.country ? ", " + state.destination.country : ""}`;
    message.textContent = `Showing ${state.destination.name}. Add places to start planning.`;
    loadSamplePlaces();
    await loadWeather();
    initMap();
    state.map.setView([result.latitude, result.longitude], 12);
    renderMapMarkers();
    $("#explore").scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    message.textContent = error.message || "Something went wrong. Please try again.";
  }
}

function loadSamplePlaces() {
  const { latitude, longitude } = state.destination;
  state.places = samplePlaces.map((place, index) => ({
    ...place,
    id: `${state.destination.name.toLowerCase().replace(/\W/g, "-")}-${index}`,
    latitude: latitude + place.latOffset,
    longitude: longitude + place.lonOffset
  }));
  renderPlaces();
}

async function loadWeather() {
  const { latitude, longitude } = state.destination;
  const target = $("#weatherInfo");
  target.textContent = "Loading weather...";
  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`);
    if (!response.ok) throw new Error("Weather unavailable");
    const data = await response.json();
    const current = data.current;
    target.textContent = `${Math.round(current.temperature_2m)}°F · Feels like ${Math.round(current.apparent_temperature)}°F · Wind ${Math.round(current.wind_speed_10m)} mph`;
  } catch {
    target.textContent = "Weather currently unavailable";
  }
}

function renderPlaces() {
  $("#placeCount").textContent = `${state.places.length} places`;
  $("#placeList").innerHTML = state.places.map(place => `
    <article class="place-item">
      <div>
        <h4>${escapeHTML(place.name)}</h4>
        <p>${escapeHTML(place.description)}</p>
        <div class="place-meta">★ ${place.rating.toFixed(1)} · ${escapeHTML(place.category)} · ${place.cost ? "$" + place.cost : "Free"}</div>
      </div>
      <button class="place-add" type="button" data-add-place="${place.id}" aria-label="Add ${escapeHTML(place.name)} to itinerary">+</button>
    </article>`).join("");
}

function renderMapMarkers() {
  if (!state.map) return;
  state.markers.forEach(marker => marker.remove());
  state.markers = [];
  state.places.forEach(place => {
    const marker = L.marker([place.latitude, place.longitude]).addTo(state.map);
    marker.bindPopup(`<strong>${escapeHTML(place.name)}</strong><br>${escapeHTML(place.category)} · ★ ${place.rating.toFixed(1)}<br><button onclick="window.addPlaceById('${place.id}')">Add to itinerary</button>`);
    state.markers.push(marker);
  });
}

function addPlace(place) {
  if (!place || state.activities.some(item => item.id === place.id)) return;
  state.activities.push({ ...place });
  renderActivityBank();
  renderSchedule();
  updateTotals();
}

window.addPlaceById = (id) => addPlace(state.places.find(place => place.id === id));

function renderActivityBank() {
  const bank = $("#activityBank");
  if (!state.activities.length) {
    bank.innerHTML = '<div class="empty-state">Explore a destination and add places to get started.</div>';
    return;
  }
  bank.innerHTML = state.activities.map(activity => `
    <div class="activity-chip" draggable="true" data-activity-id="${activity.id}">
      <button class="remove-chip" type="button" data-remove-activity="${activity.id}" aria-label="Remove activity">×</button>
      <strong>${escapeHTML(activity.name)}</strong>
      <small>${escapeHTML(activity.category || "Personal activity")} · ${activity.cost ? "$" + activity.cost : "Free"}</small>
    </div>`).join("");
  bank.querySelectorAll(".activity-chip").forEach(chip => {
    chip.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/plain", chip.dataset.activityId);
      event.dataTransfer.effectAllowed = "move";
    });
  });
}

function getDayCount() {
  return Math.max(1, Math.min(10, Number($("#dayCount").value) || 5));
}

function renderSchedule() {
  const days = getDayCount();
  for (const day in state.schedule) if (Number(day) > days) delete state.schedule[day];
  const start = $("#startDate").value ? new Date(`${$("#startDate").value}T12:00:00`) : null;
  $("#daysArea").innerHTML = Array.from({ length: days }, (_, index) => {
    const day = index + 1;
    const date = start ? new Date(start.getTime() + index * 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
    const items = state.schedule[day] || [];
    return `<section class="day-column" data-day="${day}">
      <div class="day-heading"><strong>Day ${day}</strong><span>${date}</span></div>
      ${items.length ? items.map(item => `
        <div class="scheduled-item">
          <button type="button" data-remove-scheduled="${item.id}" data-day="${day}" aria-label="Remove from schedule">×</button>
          <strong>${escapeHTML(item.name)}</strong>
          <small>${escapeHTML(item.category || "Personal activity")} · ${item.cost ? "$" + item.cost : "Free"}</small>
          <input type="text" data-note-id="${item.id}" data-note-day="${day}" placeholder="Add a note..." value="${escapeHTML(item.note || "")}">
        </div>`).join("") : '<div class="drop-hint">Drop an activity here</div>'}
    </section>`;
  }).join("");

  document.querySelectorAll(".day-column").forEach(column => {
    column.addEventListener("dragover", event => { event.preventDefault(); column.classList.add("drag-over"); });
    column.addEventListener("dragleave", () => column.classList.remove("drag-over"));
    column.addEventListener("drop", event => {
      event.preventDefault();
      column.classList.remove("drag-over");
      const id = event.dataTransfer.getData("text/plain");
      scheduleActivity(id, Number(column.dataset.day));
    });
  });
}

function scheduleActivity(id, day) {
  const activity = state.activities.find(item => item.id === id);
  if (!activity) return;
  for (const key in state.schedule) state.schedule[key] = state.schedule[key].filter(item => item.id !== id);
  if (!state.schedule[day]) state.schedule[day] = [];
  state.schedule[day].push({ ...activity });
  renderSchedule();
  updateTotals();
}

function updateTotals() {
  const planned = Object.values(state.schedule).flat();
  $("#activitySummary").textContent = `${planned.length} planned activit${planned.length === 1 ? "y" : "ies"}`;
  $("#totalCost").textContent = "$" + planned.reduce((sum, item) => sum + (Number(item.cost) || 0), 0).toLocaleString();
}

function saveTrip() {
  const trip = {
    name: $("#tripName").value,
    startDate: $("#startDate").value,
    dayCount: getDayCount(),
    budget: $("#tripBudgetAmount").value,
    destination: state.destination,
    activities: state.activities,
    schedule: state.schedule
  };
  localStorage.setItem("postmark-trip", JSON.stringify(trip));
  $("#saveTripButton").textContent = "Saved ✓";
  setTimeout(() => $("#saveTripButton").textContent = "Save trip", 1600);
}

function loadTrip() {
  const raw = localStorage.getItem("postmark-trip");
  if (!raw) return;
  try {
    const trip = JSON.parse(raw);
    $("#tripName").value = trip.name || "My next adventure";
    $("#startDate").value = trip.startDate || "";
    $("#dayCount").value = trip.dayCount || 5;
    $("#tripBudgetAmount").value = trip.budget || 1500;
    state.activities = trip.activities || [];
    state.schedule = trip.schedule || {};
    renderActivityBank();
    renderSchedule();
    updateTotals();
    if (trip.destination) findDestination(trip.destination.name);
  } catch (error) {
    console.warn("Could not load saved trip", error);
  }
}

function exportItinerary() {
  const lines = [
    $("#tripName").value,
    state.destination ? `${state.destination.name}, ${state.destination.country}` : "Destination not selected",
    `Start date: ${$("#startDate").value || "Not set"}`,
    ""
  ];
  for (let day = 1; day <= getDayCount(); day++) {
    lines.push(`DAY ${day}`);
    (state.schedule[day] || []).forEach(item => lines.push(`- ${item.name} (${item.cost ? "$" + item.cost : "Free"})${item.note ? " | " + item.note : ""}`));
    lines.push("");
  }
  lines.push(`Estimated activity cost: ${$("#totalCost").textContent}`);
  downloadBlob(new Blob([lines.join("\n")], { type: "text/plain" }), "postmark-itinerary.txt");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function addCustomActivity() {
  const name = $("#customActivityName").value.trim();
  if (!name) return;
  const item = { id: `custom-${Date.now()}`, name, category: "Custom activity", cost: 0, description: "Added by you." };
  state.activities.push(item);
  $("#customActivityName").value = "";
  renderActivityBank();
}

function updatePostcard() {
  $("#postcardFrontCaption").textContent = $("#postcardLocation").value || "Greetings from somewhere lovely";
  $("#postcardMessagePreview").textContent = $("#postcardMessage").value || "Wish you were here!";
  $("#postcardCanvas").className = `postcard theme-${$("#postcardTheme").value}`;
}

function savePostcard() {
  const card = {
    location: $("#postcardLocation").value,
    message: $("#postcardMessage").value,
    theme: $("#postcardTheme").value,
    photo: state.postcardPhoto,
    created: new Date().toISOString()
  };
  state.postcards.unshift(card);
  try { localStorage.setItem("postmark-postcards", JSON.stringify(state.postcards)); }
  catch { $("#postcardStatus").textContent = "Storage is full. Try a smaller photo."; return; }
  renderScrapbook();
  $("#postcardStatus").textContent = "Saved to your scrapbook!";
}

function renderScrapbook() {
  const grid = $("#scrapbookGrid");
  if (!state.postcards.length) {
    grid.innerHTML = '<div class="empty-state">Your saved postcards will appear here.</div>';
    return;
  }
  grid.innerHTML = state.postcards.map(card => `
    <article class="scrapbook-card">
      <div class="scrapbook-thumb" style="${card.photo ? `background-image:url('${card.photo}')` : ""}">${card.photo ? "" : "A little memory"}</div>
      <p>${escapeHTML(card.location || "A favorite place")}</p>
      <small>${escapeHTML(card.message || "")}</small>
    </article>`).join("");
}

async function downloadPostcard() {
  updatePostcard();
  if (!window.html2canvas) {
    $("#postcardStatus").textContent = "The export library did not load. Check your internet connection.";
    return;
  }
  try {
    const canvas = await html2canvas($("#postcardCanvas"), { scale: 2, backgroundColor: null, useCORS: true });
    canvas.toBlob(blob => {
      if (blob) downloadBlob(blob, "my-postmark-postcard.png");
      else $("#postcardStatus").textContent = "Could not export this postcard.";
    });
  } catch {
    $("#postcardStatus").textContent = "Could not export. Try using a photo saved on your device.";
  }
}

function loadSavedPostcards() {
  try { state.postcards = JSON.parse(localStorage.getItem("postmark-postcards") || "[]"); }
  catch { state.postcards = []; }
  renderScrapbook();
}

function recommendDestination(event) {
  event.preventDefault();
  const style = $("#tripStyle").value;
  const choices = destinationMatches[style] || ["Paris", "Tokyo", "Rome"];
  const budget = $("#tripBudget").value;
  const index = budget === "low" ? 1 : budget === "high" ? 2 : 0;
  const pick = choices[index % choices.length];
  $("#quizResult").innerHTML = `Your match: <strong>${escapeHTML(pick)}</strong>. We matched this destination to your preferred trip style. <button type="button" class="text-link" id="openRecommendation">Explore it →</button>`;
  $("#openRecommendation").addEventListener("click", () => {
    $("#destinationInput").value = pick;
    findDestination(pick);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initMap();
  $("#destinationForm").addEventListener("submit", event => {
    event.preventDefault();
    const city = $("#destinationInput").value.trim();
    if (city) findDestination(city);
  });
  $("#presetDestinations").addEventListener("click", event => {
    const card = event.target.closest("[data-city]");
    if (!card) return;
    $("#destinationInput").value = card.dataset.city;
    findDestination(card.dataset.city);
  });
  $("#quizForm").addEventListener("submit", recommendDestination);
  $("#placeList").addEventListener("click", event => {
    const button = event.target.closest("[data-add-place]");
    if (button) addPlace(state.places.find(place => place.id === button.dataset.addPlace));
  });
  $("#activityBank").addEventListener("click", event => {
    const button = event.target.closest("[data-remove-activity]");
    if (!button) return;
    const id = button.dataset.removeActivity;
    state.activities = state.activities.filter(item => item.id !== id);
    for (const day in state.schedule) state.schedule[day] = state.schedule[day].filter(item => item.id !== id);
    renderActivityBank(); renderSchedule(); updateTotals();
  });
  $("#daysArea").addEventListener("click", event => {
    const button = event.target.closest("[data-remove-scheduled]");
    if (!button) return;
    const day = button.dataset.day, id = button.dataset.removeScheduled;
    state.schedule[day] = (state.schedule[day] || []).filter(item => item.id !== id);
    renderSchedule(); updateTotals();
  });
  $("#daysArea").addEventListener("input", event => {
    const input = event.target.closest("[data-note-id]");
    if (!input) return;
    const item = (state.schedule[input.dataset.noteDay] || []).find(entry => entry.id === input.dataset.noteId);
    if (item) item.note = input.value;
  });
  $("#addCustomActivity").addEventListener("click", addCustomActivity);
  $("#dayCount").addEventListener("change", () => { renderSchedule(); updateTotals(); });
  $("#startDate").addEventListener("change", renderSchedule);
  $("#saveTripButton").addEventListener("click", saveTrip);
  $("#savedTripButton").addEventListener("click", () => {
    loadTrip();
    $("#planner").scrollIntoView({ behavior: "smooth" });
  });
  $("#exportTripButton").addEventListener("click", exportItinerary);
  $("#photoUpload").addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.postcardPhoto = reader.result;
      $("#postcardPhoto").style.backgroundImage = `url("${reader.result}")`;
      $("#postcardPhoto .photo-placeholder")?.remove();
    };
    reader.readAsDataURL(file);
  });
  ["postcardLocation", "postcardMessage", "postcardTheme"].forEach(id => $(`#${id}`).addEventListener("input", updatePostcard));
  $("#savePostcardButton").addEventListener("click", savePostcard);
  $("#downloadPostcardButton").addEventListener("click", downloadPostcard);
  loadSavedPostcards();
  renderActivityBank();
  renderSchedule();
  updateTotals();
  loadTrip();
});
