const $ = (selector, root = document) => root.querySelector(selector);
const API_BASE = "https://cse2004.com/api";
const API_KEY = "g6gpi9zhofot";

const state = {
  destination: null,
  places: [],
  placeMode: "attractions",
  placeCache: new Map(),
  activities: [],
  schedule: {},
  map: null,
  markers: [],
  postcardPhoto: null,
  postcardDecorations: [],
  scrapbookDecorations: [],
  postcards: [],
  currentTripId: null,
};

function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char],
  );
}

function apiHeaders() {
  return { Authorization: `Bearer ${API_KEY}` };
}

function initSiteNavigation() {
  const header = $(".site-header");
  const toggle = $("#menuToggle");
  const nav = $("#mainNav");
  if (!header || !toggle || !nav) return;
  const setOpen = (open) => {
    header.classList.toggle("menu-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute(
      "aria-label",
      open ? "Close navigation" : "Open navigation",
    );
  };
  toggle.addEventListener("click", () => {
    setOpen(toggle.getAttribute("aria-expanded") !== "true");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
  document.addEventListener("click", (event) => {
    if (!header.contains(event.target)) setOpen(false);
  });
}

function showToast(message) {
  const toast = $("#siteToast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(showToast.timeoutId);
  showToast.timeoutId = setTimeout(
    () => toast.classList.remove("is-visible"),
    2400,
  );
}

function getSavedTrips() {
  try {
    const saved = JSON.parse(localStorage.getItem("postcard-trips") || "[]");
    if (saved.length) return saved;
    const legacy = JSON.parse(localStorage.getItem("postcard-trip") || "null");
    if (!legacy) return [];
    const migrated = [
      {
        ...legacy,
        id: `trip-${Date.now()}`,
        updatedAt: new Date().toISOString(),
      },
    ];
    localStorage.setItem("postcard-trips", JSON.stringify(migrated));
    return migrated;
  } catch {
    return [];
  }
}

function renderSavedTrips() {
  const list = $("#savedTripsList");
  if (!list) return;
  const trips = getSavedTrips();
  if (!trips.length) {
    list.innerHTML =
      '<p class="empty-state">Your saved trips will show up here.</p>';
    return;
  }
  list.innerHTML = trips
    .map(
      (trip) => `
    <article class="saved-trip-row">
      <button class="saved-trip-open" type="button" data-open-trip="${escapeHTML(trip.id)}">
        <strong>${escapeHTML(trip.name || "Untitled trip")}</strong>
        <span>${escapeHTML(trip.destination ? `${trip.destination.name}, ${trip.destination.country || ""}` : "Destination not set")}</span>
        <small>${trip.startDate ? new Date(`${trip.startDate}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Dates not set"} · ${Number(trip.dayCount) || 4} days</small>
      </button>
      <button class="saved-trip-delete" type="button" data-delete-trip="${escapeHTML(trip.id)}" aria-label="Delete ${escapeHTML(trip.name || "trip")}">×</button>
    </article>`,
    )
    .join("");
}

function initSavedTrips() {
  const dialog = $("#tripsDialog");
  if (!dialog) return;
  $("#myTripsButton")?.addEventListener("click", () => {
    renderSavedTrips();
    dialog.showModal();
  });
  $("#closeTripsDialog")?.addEventListener("click", () => dialog.close());
  $("#savedTripsList")?.addEventListener("click", (event) => {
    const openButton = event.target.closest("[data-open-trip]");
    if (openButton) {
      const trip = getSavedTrips().find(
        (item) => item.id === openButton.dataset.openTrip,
      );
      if (trip && $("#tripName")) {
        loadTrip(trip);
        if (trip.destination) findDestination(trip.destination.name);
      } else if (trip) {
        location.href = `trip.html?tripId=${encodeURIComponent(trip.id)}`;
        return;
      }
      dialog.close();
      $("#planner")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const deleteButton = event.target.closest("[data-delete-trip]");
    if (deleteButton) {
      const remaining = getSavedTrips().filter(
        (item) => item.id !== deleteButton.dataset.deleteTrip,
      );
      localStorage.setItem("postcard-trips", JSON.stringify(remaining));
      if (state.currentTripId === deleteButton.dataset.deleteTrip)
        state.currentTripId = null;
      renderSavedTrips();
      showToast("Trip removed from My trips.");
    }
  });
  $("#newTripButton")?.addEventListener("click", () => {
    if (!$("#tripName")) {
      location.href = "trip.html?new=1";
      return;
    }
    state.currentTripId = null;
    state.destination = null;
    state.activities = [];
    state.schedule = {};
    $("#tripName").value = "My next adventure";
    $("#startDate").value = "";
    $("#dayCount").value = "4";
    $("#destinationInput").value = "";
    $("#destinationTitle").textContent = "Explore a destination";
    $("#placeList").innerHTML =
      '<div class="empty-state">Search for a destination to discover real attractions.</div>';
    $("#placeCount").textContent = "0 places";
    state.markers.forEach((marker) => marker.remove());
    state.markers = [];
    renderActivityBank();
    renderSchedule();
    dialog.close();
    $("#destinationForm")?.scrollIntoView({ behavior: "smooth" });
  });
}

function initMap() {
  const element = $("#map");
  if (!element || !window.L || state.map) return;
  state.map = L.map(element).setView([48.8566, 2.3522], 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(state.map);
}

async function findDestination(city, { redirect = false } = {}) {
  const message = $("#searchMessage");
  if (message) message.textContent = "Finding your destination...";
  try {
    const response = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
    );
    if (!response.ok) throw new Error("The location service is unavailable.");
    const data = await response.json();
    if (!data.results?.length)
      throw new Error(
        "We couldn't find that place. Try a nearby city or a different spelling.",
      );
    const result = data.results[0];
    state.destination = {
      name: result.name,
      country: result.country || "",
      latitude: result.latitude,
      longitude: result.longitude,
    };
    localStorage.setItem(
      "postcard-destination",
      JSON.stringify(state.destination),
    );
    if (redirect || !$("#map")) {
      location.href = `trip.html?destination=${encodeURIComponent(state.destination.name)}#explore`;
      return;
    }
    await loadDestination();
  } catch (error) {
    if (message)
      message.textContent =
        error.message || "Something went wrong. Please try again.";
    const status = $("#destinationStatus");
    if (status)
      status.textContent =
        error.message || "Something went wrong. Please try again.";
  }
}

async function loadDestination() {
  if (!state.destination) return;
  document.body.classList.add("has-destination");
  $("#changeDestinationButton")?.removeAttribute("hidden");
  const { name, country, latitude, longitude } = state.destination;
  const title = $("#destinationTitle");
  if (title) title.textContent = `${name}${country ? `, ${country}` : ""}`;
  const searchMessage = $("#searchMessage");
  if (searchMessage)
    searchMessage.textContent = `Showing ${name}. Add places to start planning.`;
  const status = $("#destinationStatus");
  if (status) status.textContent = `Finding places in ${name}...`;
  await Promise.all([loadPlaces(), loadWeather()]);
  initMap();
  if (state.map) {
    state.map.setView([latitude, longitude], 13);
    state.map.invalidateSize();
    renderMapMarkers();
  }
}

async function loadPlaces(mode = state.placeMode) {
  const { name, latitude, longitude } = state.destination;
  const cacheKey = `${latitude},${longitude}:${mode}`;

  const cachedPlaces = sessionStorage.getItem(cacheKey);

if (cachedPlaces) {
  state.places = JSON.parse(cachedPlaces);
  renderPlaces();
  renderMapMarkers();
  return;
}   
  const query = new URLSearchParams({
    query:
      mode === "restaurants"
        ? `restaurants in ${name}`
        : `top tourist attractions in ${name}`,
    limit: "10",
    latitude: String(latitude),
    longitude: String(longitude),
    radius: "15000",
  });
  try {
    const response = await fetch(`${API_BASE}/places/search?${query}`, {
      headers: apiHeaders(),
    });
    
    if (!response.ok) {
    const errorDetails = await response.text();

    console.error("Places API error:", {
        status: response.status,
        statusText: response.statusText,
        details: errorDetails,
        retryAfter: response.headers.get("Retry-After"),
    });

    throw new Error(
        response.status === 429
        ? "The Places API has reached a request limit. Check the console for details."
        : `Places API error (${response.status}). Check the console for details.`
    );
    }

    const data = await response.json();
    state.places = (data.places || [])
      .map((place) => ({
        id: place.id,
        mode,
        name: place.displayName?.text || "Untitled place",
        category: place.primaryTypeDisplayName?.text || "Attraction",
        description: place.formattedAddress || "Address unavailable",
        address: place.formattedAddress || "",
        rating: Number(place.rating) || null,
        reviewCount: Number(place.userRatingCount) || 0,
        latitude: place.location?.latitude,
        longitude: place.location?.longitude,
        photo: place.photos?.[0]?.url || "",
        mapsUrl: place.googleMapsUri || "",
        priceLevel: place.priceLevel || "",
        cost: 0,
      }))
      .filter(
        (place) =>
          Number.isFinite(place.latitude) && Number.isFinite(place.longitude),
      );
    state.placeCache.set(cacheKey, state.places);
    sessionStorage.setItem(cacheKey, JSON.stringify(state.places));
    renderPlaces();
    renderMapMarkers();
    const destinationStatus = $("#destinationStatus");
    if (destinationStatus)
      destinationStatus.textContent = `${state.places.length} live places found in ${name}.`;
  } catch (error) {
    state.places = [];
    renderPlaces(error.message);
    const destinationStatus = $("#destinationStatus");
    if (destinationStatus) destinationStatus.textContent = error.message;
  }
}

async function loadWeather() {
  if (!state.destination) return;
  const { latitude, longitude } = state.destination;
  const target = $("#weatherInfo");
  if (!target) return;
  target.textContent = "Loading weather...";
  try {
    const response = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`,
    );
    if (!response.ok) throw new Error("Weather unavailable");
    const { current } = await response.json();
    target.textContent = `${Math.round(current.temperature_2m)}°F · Feels like ${Math.round(current.apparent_temperature)}°F · Wind ${Math.round(current.wind_speed_10m)} mph`;
  } catch {
    target.textContent = "Weather currently unavailable";
  }
}

function renderPlaces(errorMessage = "") {
  const list = $("#placeList");
  if (!list) return;
  $("#placeCount").textContent = `${state.places.length} places`;
  if (!state.places.length) {
    list.innerHTML = `<div class="empty-state">${escapeHTML(errorMessage || "Search for a destination to discover places to visit.")}</div>`;
    return;
  }
  const priceLabels = {
    PRICE_LEVEL_FREE: "Free",
    PRICE_LEVEL_INEXPENSIVE: "$",
    PRICE_LEVEL_MODERATE: "$$",
    PRICE_LEVEL_EXPENSIVE: "$$$",
    PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
  };
  list.innerHTML = state.places
    .map(
      (place) => `
    <article class="place-item">
      <div class="place-copy">
        ${place.photo ? `<img class="place-photo" src="${escapeHTML(place.photo)}" alt="" loading="lazy">` : ""}
        <h4>${escapeHTML(place.name)}</h4>
        <p>${escapeHTML(place.address)}</p>
        <div class="place-meta">${place.rating ? `★ ${place.rating.toFixed(1)} · ${place.reviewCount.toLocaleString()} reviews · ` : ""}${escapeHTML(place.category)}${priceLabels[place.priceLevel] ? ` · ${priceLabels[place.priceLevel]}` : ""}</div>
        <div class="place-links">
          ${place.mapsUrl ? `<a href="${escapeHTML(place.mapsUrl)}" target="_blank" rel="noreferrer">Google Maps</a>` : ""}
          <button type="button" data-place-reviews="${escapeHTML(place.id)}" aria-expanded="false">Reviews</button>
        </div>
        <div class="place-reviews" data-reviews-for="${escapeHTML(place.id)}" hidden></div>
      </div>
      <button class="place-add${state.activities.some((activity) => activity.id === place.id) ? " is-added" : ""}" type="button" data-add-place="${escapeHTML(place.id)}" aria-label="${state.activities.some((activity) => activity.id === place.id) ? "Already added" : `Add ${escapeHTML(place.name)} to itinerary`}" aria-pressed="${state.activities.some((activity) => activity.id === place.id)}" ${state.activities.some((activity) => activity.id === place.id) ? "disabled" : ""}>${state.activities.some((activity) => activity.id === place.id) ? "✓" : "+"}</button>
    </article>`,
    )
    .join("");
}

function renderMapMarkers() {
  if (!state.map) return;
  state.markers.forEach((marker) => marker.remove());
  state.markers = state.places.map((place) => {
    const colorClass =
      place.mode === "restaurants" ? "restaurant-marker" : "attraction-marker";
    const markerIcon = L.divIcon({
      className: "place-marker-shell",
      html: `<span class="place-marker ${colorClass}"></span>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });
    const marker = L.marker([place.latitude, place.longitude], {
      icon: markerIcon,
    }).addTo(state.map);
    const popup = `<div class="map-popup"><strong>${escapeHTML(place.name)}</strong><span>${place.rating ? `★ ${place.rating.toFixed(1)} · ` : ""}${escapeHTML(place.category)}</span><button class="button button-outline" type="button" data-map-add="${escapeHTML(place.id)}">Add to saved places</button></div>`;
    marker.bindPopup(popup);
    marker.on("popupopen", (event) => {
      event.popup
        .getElement()
        .querySelector("[data-map-add]")
        ?.addEventListener("click", () => addPlace(place));
    });
    return marker;
  });
}

async function loadReviews(id) {
  const target = $(`[data-reviews-for="${CSS.escape(id)}"]`);
  if (!target) return;
  const button = $(`[data-place-reviews="${CSS.escape(id)}"]`);
  if (!target.hidden) {
    target.hidden = true;
    button?.setAttribute("aria-expanded", "false");
    return;
  }
  target.hidden = false;
  button?.setAttribute("aria-expanded", "true");
  if (target.dataset.loaded === "true") return;
  target.textContent = "Loading recent reviews...";
  try {
    const response = await fetch(
      `${API_BASE}/places/${encodeURIComponent(id)}`,
      { headers: apiHeaders() },
    );
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? "Reviews are rate-limited. Try again shortly."
          : "Reviews are unavailable.",
      );
    const place = await response.json();
    const reviews = place.reviews || [];
    target.innerHTML = reviews.length
      ? reviews
          .slice(0, 5)
          .map(
            (review) => `
      <blockquote><p>${escapeHTML(review.text?.text || review.text || "")}</p>
      <cite>${escapeHTML(review.authorAttribution?.displayName || "Google Maps reviewer")}${review.rating ? ` · ${review.rating} stars` : ""}</cite></blockquote>`,
          )
          .join("")
      : "No written reviews are available for this place.";
    target.dataset.loaded = "true";
  } catch (error) {
    target.textContent = error.message;
  }
}

function addPlace(place) {
  if (!place) return;
  if (state.activities.some((item) => item.id === place.id)) {
    showToast(`${place.name} is already in your saved places.`);
    return;
  }
  state.activities.push({ ...place });
  renderActivityBank();
  renderPlaces();
  persistActiveTrip();
  showToast(`${place.name} added to saved places.`);
}

function persistActiveTrip() {
  if (!state.currentTripId) return;
  const trips = getSavedTrips();
  const index = trips.findIndex((trip) => trip.id === state.currentTripId);
  if (index < 0) return;
  trips[index] = {
    ...trips[index],
    name: $("#tripName")?.value || trips[index].name,
    startDate: $("#startDate")?.value || "",
    dayCount: getDayCount(),
    destination: state.destination,
    activities: state.activities,
    schedule: state.schedule,
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem("postcard-trips", JSON.stringify(trips));
}

function getDayCount() {
  return Math.max(1, Math.min(10, Number($("#dayCount")?.value) || 4));
}

function renderActivityBank() {
  const bank = $("#activityBank");
  if (!bank) return;
  if (!state.activities.length) {
    bank.innerHTML =
      '<div class="empty-state">Explore a destination and add places to get started.</div>';
    return;
  }
  bank.innerHTML = state.activities
    .map(
      (activity) => `
    <div class="activity-chip" draggable="true" data-activity-id="${escapeHTML(activity.id)}">
      <button class="remove-chip" type="button" data-remove-activity="${escapeHTML(activity.id)}" aria-label="Remove activity">×</button>
      <strong>${escapeHTML(activity.name)}</strong><small>${escapeHTML(activity.category || "Personal activity")}</small>
      <div class="quick-schedule"><label class="sr-only" for="bankDay-${escapeHTML(activity.id)}">Choose a day for ${escapeHTML(activity.name)}</label><select id="bankDay-${escapeHTML(activity.id)}" data-bank-day>${Array.from({ length: getDayCount() }, (_, index) => `<option value="${index + 1}">Day ${index + 1}</option>`).join("")}</select><button class="button button-outline" type="button" data-schedule-activity> Add to day </button></div>
    </div>`,
    )
    .join("");
  bank.querySelectorAll(".activity-chip").forEach((chip) =>
    chip.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", chip.dataset.activityId);
      event.dataTransfer.effectAllowed = "move";
    }),
  );
}

function renderSchedule() {
  const area = $("#daysArea");
  if (!area) return;
  const days = getDayCount();
  for (const day in state.schedule)
    if (Number(day) > days) delete state.schedule[day];
  const startValue = $("#startDate")?.value;
  const start = startValue ? new Date(`${startValue}T12:00:00`) : null;
  area.innerHTML = Array.from({ length: days }, (_, index) => {
    const day = index + 1;
    const date = start
      ? new Date(start.getTime() + index * 86400000).toLocaleDateString(
          undefined,
          { month: "short", day: "numeric" },
        )
      : "";
    const items = state.schedule[day] || [];
    return `<section class="day-column" data-day="${day}">
      <div class="day-heading"><strong>Day ${day}</strong><span>${date}</span></div>
      ${
        items.length
          ? items
              .map(
                (
                  item,
                ) => `<article class="scheduled-item" draggable="true" data-schedule-id="${escapeHTML(item.id)}" data-day="${day}">
              <div class="scheduled-item-heading"><span class="drag-grip" aria-hidden="true">⠿</span><strong>${escapeHTML(item.name)}</strong><div class="schedule-reorder"><button type="button" data-move-scheduled="${escapeHTML(item.id)}" data-day="${day}" data-direction="-1" aria-label="Move ${escapeHTML(item.name)} earlier">↑</button><button type="button" data-move-scheduled="${escapeHTML(item.id)}" data-day="${day}" data-direction="1" aria-label="Move ${escapeHTML(item.name)} later">↓</button></div><button type="button" data-remove-scheduled="${escapeHTML(item.id)}" data-day="${day}" aria-label="Remove from schedule">×</button></div>
        <small>${escapeHTML(item.category || "Personal activity")}</small>
        <label class="schedule-field">Time<input type="time" data-time-id="${escapeHTML(item.id)}" data-time-day="${day}" value="${escapeHTML(item.time || "")}"></label>
        <label class="schedule-field">Estimate ($)<input type="number" min="0" step="1" inputmode="decimal" data-cost-id="${escapeHTML(item.id)}" data-cost-day="${day}" value="${escapeHTML(item.estimatedCost ?? "")}" placeholder="Add estimate"></label>
              <label class="move-day-field">Move to<select data-move-day="${escapeHTML(item.id)}" data-from-day="${day}">${Array.from({ length: days }, (_, index) => `<option value="${index + 1}" ${index + 1 === day ? "selected" : ""}>Day ${index + 1}</option>`).join("")}</select></label>
        <input class="schedule-note" type="text" data-note-id="${escapeHTML(item.id)}" data-note-day="${day}" placeholder="Add a note..." value="${escapeHTML(item.note || "")}">
      </article>`,
              )
              .join("")
          : '<div class="drop-hint">Drop an activity here</div>'
      }
    </section>`;
  }).join("");
  area.querySelectorAll(".day-column").forEach((column) => {
    column.addEventListener("dragover", (event) => {
      event.preventDefault();
      column.classList.add("drag-over");
    });
    column.addEventListener("dragleave", () =>
      column.classList.remove("drag-over"),
    );
    column.addEventListener("drop", (event) => {
      event.preventDefault();
      column.classList.remove("drag-over");
      const targetItem = event.target.closest("[data-schedule-id]");
      const day = Number(column.dataset.day);
      if (
        event.dataTransfer.types.includes("application/x-postcard-schedule")
      ) {
        const dragged = JSON.parse(
          event.dataTransfer.getData("application/x-postcard-schedule"),
        );
        moveScheduledItem(
          dragged.id,
          Number(dragged.day),
          day,
          targetItem?.dataset.scheduleId,
        );
      } else {
        scheduleActivity(event.dataTransfer.getData("text/plain"), day);
      }
    });
  });
  area.querySelectorAll(".scheduled-item").forEach((item) => {
    item.addEventListener("dragstart", (event) => {
      if (event.target.closest("input, button")) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(
        "application/x-postcard-schedule",
        JSON.stringify({ id: item.dataset.scheduleId, day: item.dataset.day }),
      );
      event.dataTransfer.effectAllowed = "move";
      item.classList.add("is-dragging");
    });
    item.addEventListener("dragend", () =>
      item.classList.remove("is-dragging"),
    );
  });
  updateTotals();
}

function scheduleActivity(id, day) {
  const activity = state.activities.find((item) => item.id === id);
  if (!activity) return;
  const priorSchedule = Object.values(state.schedule)
    .flat()
    .find((item) => item.id === id);
  for (const key in state.schedule)
    state.schedule[key] = state.schedule[key].filter((item) => item.id !== id);
  state.schedule[day] ||= [];
  state.schedule[day].push(
    priorSchedule || { ...activity, time: "", estimatedCost: "" },
  );
  renderSchedule();
  persistActiveTrip();
}

function moveScheduledItem(id, fromDay, toDay, beforeId) {
  if (id === beforeId) return;
  const source = state.schedule[fromDay] || [];
  const sourceIndex = source.findIndex((item) => item.id === id);
  if (sourceIndex < 0) return;
  const [item] = source.splice(sourceIndex, 1);
  const destination = state.schedule[toDay] || (state.schedule[toDay] = []);
  let insertAt = beforeId
    ? destination.findIndex((entry) => entry.id === beforeId)
    : destination.length;
  if (insertAt < 0) insertAt = destination.length;
  destination.splice(insertAt, 0, item);
  renderSchedule();
  persistActiveTrip();
}

function updateTotals() {
  const summary = $("#activitySummary");
  if (!summary) return;
  const planned = Object.values(state.schedule).flat();
  summary.textContent = `${planned.length} planned activit${planned.length === 1 ? "y" : "ies"}`;
  const estimated = planned.reduce(
    (sum, item) => sum + (Number(item.estimatedCost) || 0),
    0,
  );
  $("#totalCost").textContent = planned.some(
    (item) => item.estimatedCost !== "" && item.estimatedCost != null,
  )
    ? `$${estimated.toLocaleString()}`
    : "$0";
}

function saveTrip() {
  const trip = {
    id: state.currentTripId || `trip-${Date.now()}`,
    name: $("#tripName").value,
    startDate: $("#startDate").value,
    dayCount: getDayCount(),
    destination: state.destination,
    activities: state.activities,
    schedule: state.schedule,
    updatedAt: new Date().toISOString(),
  };
  const trips = getSavedTrips();
  const existingIndex = trips.findIndex((saved) => saved.id === trip.id);
  if (existingIndex >= 0) trips[existingIndex] = trip;
  else trips.unshift(trip);
  state.currentTripId = trip.id;
  localStorage.setItem("postcard-trips", JSON.stringify(trips));
  localStorage.setItem("postcard-active-trip", trip.id);
  renderSavedTrips();
  const button = $("#saveTripButton");
  button.textContent = "Trip saved ✓";
  showToast(`${trip.name || "Trip"} saved to My trips.`);
  setTimeout(() => {
    button.textContent = "Save trip";
  }, 1600);
}

function loadTrip(trip) {
  try {
    if (!trip) {
      const trips = getSavedTrips();
      const activeId = localStorage.getItem("postcard-active-trip");
      trip = trips.find((saved) => saved.id === activeId);
    }
    if (!trip) return;
    state.currentTripId = trip.id || null;
    $("#tripName").value = trip.name || "My next adventure";
    $("#startDate").value = trip.startDate || "";
    $("#dayCount").value = trip.dayCount || 4;
    state.activities = trip.activities || [];
    state.schedule = trip.schedule || {};
    state.destination = trip.destination || null;
    $("#destinationInput").value = trip.destination?.name || "";
    renderActivityBank();
    renderSchedule();
    localStorage.setItem("postcard-active-trip", trip.id || "");
  } catch (error) {
    console.warn("Could not load saved trip", error);
  }
}

function exportItinerary() {
  document.body.classList.add("print-itinerary");
  window.addEventListener(
    "afterprint",
    () => document.body.classList.remove("print-itinerary"),
    { once: true },
  );
  window.print();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function addCustomActivity() {
  const name = $("#customActivityName").value.trim();
  if (!name) return;
  state.activities.push({
    id: `custom-${Date.now()}`,
    name,
    category: "Personal activity",
    cost: 0,
  });
  $("#customActivityName").value = "";
  renderActivityBank();
  showToast(`${name} added to saved places.`);
}

function updatePostcard() {
  $("#postcardGreetingPreview").textContent =
    $("#postcardGreeting").value || "Wish you were here!";
  $("#postcardFrontCaption").textContent =
    $("#postcardLocation").value || "Greetings from somewhere lovely";
  $("#postcardMessagePreview").textContent =
    $("#postcardMessage").value || "Wish you were here!";
  $("#postcardCanvas").className =
    `postcard theme-${$("#postcardTheme").value}`;
}


function renderDecorations(layer, decorations) {
  if (!layer) return;

  layer.innerHTML = decorations
    .map(
      (decoration, index) => `
    <span
      class="placed-sticker${decoration.image ? " is-image-sticker" : ""}"
      draggable="true"
      data-sticker-index="${index}"
      style="
        left:${decoration.x}%;
        top:${decoration.y}%;
        width:${decoration.width || 100}px;
        height:${decoration.height || 100}px;
      "
      aria-label="Move ${escapeHTML(decoration.alt || decoration.mark || "sticker")}"
    >
      ${
        decoration.image
          ? `<img draggable="false" src="${escapeHTML(decoration.image)}" alt="${escapeHTML(decoration.alt || "Vintage travel sticker")}" crossorigin="anonymous">`
          : escapeHTML(decoration.mark || "")
      }
      <button
        class="decoration-remove"
        type="button"
        data-remove-decoration="${index}"
        aria-label="Remove decoration"
      >×</button>
      ${
        decoration.image
          ? `<span class="sticker-resize-handle" aria-label="Resize sticker"></span>`
          : ""
      }
    </span>`,
    )
    .join("");
}


function addDecoration(target, sticker, x = 50, y = 50) {
  const decorations =
    target === "scrapbook"
      ? state.scrapbookDecorations
      : state.postcardDecorations;
  decorations.push({
    mark: sticker.id,
    image: sticker.image,
    alt: sticker.alt,
    x: Math.max(4, Math.min(96, x)),
    y: Math.max(4, Math.min(96, y)),
  });
  const layer =
    target === "scrapbook"
      ? $("#scrapbookDecorationLayer")
      : $("#postcardDecorationLayer");
  localStorage.setItem(
    target === "scrapbook"
      ? "postmark-scrapbook-decorations"
      : "postmark-postcard-decorations",
    JSON.stringify(decorations),
  );
  renderDecorations(layer, decorations);
}

function decorationPoint(event, surface) {
  const rect = surface.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * 100,
    y: ((event.clientY - rect.top) / rect.height) * 100,
  };
}

function initDecorations() {
  document.querySelectorAll(".sticker-tray").forEach((tray) => {
    tray.addEventListener("dragstart", (event) => {
      const sticker = event.target.closest("[data-sticker]");
      if (!sticker) return;
      event.dataTransfer.setData(
        "text/postcard-sticker",
        JSON.stringify({
          id: sticker.dataset.sticker,
          image: sticker.querySelector("img")?.src || "",
          alt:
            sticker.querySelector("img")?.alt ||
            sticker.title ||
            "Travel sticker",
        }),
      );
      event.dataTransfer.effectAllowed = "copy";
    });
    tray.addEventListener("click", (event) => {
      const sticker = event.target.closest("[data-sticker]");
      if (!sticker) return;
      const target = tray.dataset.decorationTarget;
      const decorations =
        target === "scrapbook"
          ? state.scrapbookDecorations
          : state.postcardDecorations;
      const count = decorations.length;
      addDecoration(
        target,
        {
          id: sticker.dataset.sticker,
          image: sticker.querySelector("img")?.src || "",
          alt:
            sticker.querySelector("img")?.alt ||
            sticker.title ||
            "Travel sticker",
        },
        47 + (count % 4) * 6,
        44 + (count % 3) * 8,
      );
    });
  });

  [
    ["#postcardCanvas", "postcard"],
    ["#scrapbookCanvas", "scrapbook"],
  ].forEach(([selector, target]) => {
    const surface = $(selector);
    if (!surface) return;
    surface.addEventListener("dragover", (event) => {
      if (event.dataTransfer.types.includes("text/postcard-sticker"))
        event.preventDefault();
    });
    surface.addEventListener("drop", (event) => {
      if (!event.dataTransfer.types.includes("text/postcard-sticker")) return;
      event.preventDefault();
      const point = decorationPoint(event, surface);
      addDecoration(
        target,
        JSON.parse(event.dataTransfer.getData("text/postcard-sticker")),
        point.x,
        point.y,
      );
    });
  });

  document.querySelectorAll("[data-decoration-layer]").forEach((layer) => {
    let movingSticker = null;
    const surface = layer.parentElement;
    layer.addEventListener("dragstart", (event) => {
      const sticker = event.target.closest(".placed-sticker");
      if (!sticker || event.target.closest(".decoration-remove")) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(
        "application/x-postcard-move-sticker",
        String(sticker.dataset.stickerIndex),
      );
      event.dataTransfer.effectAllowed = "move";
    });
    layer.addEventListener("dragover", (event) => {
      if (
        event.dataTransfer.types.includes("application/x-postcard-move-sticker")
      ) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }
    });
    layer.addEventListener("drop", (event) => {
      if (
        !event.dataTransfer.types.includes(
          "application/x-postcard-move-sticker",
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      const index = Number(
        event.dataTransfer.getData("application/x-postcard-move-sticker"),
      );
      const point = decorationPoint(event, surface);
      const target = layer.dataset.decorationLayer;
      const decorations =
        target === "scrapbook"
          ? state.scrapbookDecorations
          : state.postcardDecorations;
      if (!decorations[index]) return;
      decorations[index].x = Math.max(4, Math.min(96, point.x));
      decorations[index].y = Math.max(4, Math.min(96, point.y));
      localStorage.setItem(
        target === "scrapbook"
          ? "postmark-scrapbook-decorations"
          : "postmark-postcard-decorations",
        JSON.stringify(decorations),
      );
      renderDecorations(layer, decorations);
    });
    
    layer.addEventListener("pointerdown", (event) => {
    const sticker = event.target.closest(".placed-sticker");

    if (!sticker || event.target.closest(".decoration-remove")) return;

    event.preventDefault();

    const isResizing = event.target.closest(".sticker-resize-handle");
    const index = Number(sticker.dataset.stickerIndex);

    try {
        sticker.setPointerCapture(event.pointerId);
    } catch {}

    movingSticker = {
        pointerId: event.pointerId,
        index,
        sticker,
        mode: isResizing ? "resize" : "move",
        startX: event.clientX,
        startY: event.clientY,
        startWidth: sticker.offsetWidth,
        startHeight: sticker.offsetHeight,
        startLeft: parseFloat(sticker.style.left),
        startTop: parseFloat(sticker.style.top),
    };

    sticker.classList.add("is-moving");
    });

    layer.addEventListener("pointermove", (event) => {
    if (!movingSticker || movingSticker.pointerId !== event.pointerId) return;

    const item = movingSticker;

    if (item.mode === "resize") {
        const dx = event.clientX - item.startX;
        const dy = event.clientY - item.startY;

        const width = Math.max(30, Math.min(350, item.startWidth + dx));
        const height = Math.max(30, Math.min(350, item.startHeight + dy));

        item.sticker.style.width = `${width}px`;
        item.sticker.style.height = `${height}px`;
    } else {
        const point = decorationPoint(event, surface);

        item.sticker.style.left = `${Math.max(2, Math.min(98, point.x))}%`;
        item.sticker.style.top = `${Math.max(2, Math.min(98, point.y))}%`;
    }
    });

    const finishStickerMove = (event) => {
    if (!movingSticker || movingSticker.pointerId !== event.pointerId) return;

    const item = movingSticker;
    const target = layer.dataset.decorationLayer;

    const decorations =
        target === "scrapbook"
        ? state.scrapbookDecorations
        : state.postcardDecorations;

    const decoration = decorations[item.index];

    if (decoration) {
        if (item.mode === "resize") {
        decoration.width = item.sticker.offsetWidth;
        decoration.height = item.sticker.offsetHeight;
        } else {
        const point = decorationPoint(event, surface);
        decoration.x = Math.max(2, Math.min(98, point.x));
        decoration.y = Math.max(2, Math.min(98, point.y));
        }
    }

    localStorage.setItem(
        target === "scrapbook"
        ? "postmark-scrapbook-decorations"
        : "postmark-postcard-decorations",
        JSON.stringify(decorations),
    );

    movingSticker = null;
    renderDecorations(layer, decorations);
    };

    layer.addEventListener("pointerup", finishStickerMove);
    layer.addEventListener("pointercancel", finishStickerMove);

    layer.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-decoration]");
      if (!button) return;
      const target = layer.dataset.decorationLayer;
      const decorations =
        target === "scrapbook"
          ? state.scrapbookDecorations
          : state.postcardDecorations;
      decorations.splice(Number(button.dataset.removeDecoration), 1);
      localStorage.setItem(
        target === "scrapbook"
          ? "postmark-scrapbook-decorations"
          : "postmark-postcard-decorations",
        JSON.stringify(decorations),
      );
      renderDecorations(layer, decorations);
    });
  });

  try {
    state.postcardDecorations = JSON.parse(
      localStorage.getItem("postmark-postcard-decorations") || "[]",
    );
    state.scrapbookDecorations = JSON.parse(
      localStorage.getItem("postmark-scrapbook-decorations") || "[]",
    );
  } catch {
    state.postcardDecorations = [];
    state.scrapbookDecorations = [];
  }
  renderDecorations($("#postcardDecorationLayer"), state.postcardDecorations);
  renderDecorations($("#scrapbookDecorationLayer"), state.scrapbookDecorations);
  $("#exportScrapbookButton")?.addEventListener("click", downloadScrapbook);
}


function renderScrapbook() {
  const grid = $("#scrapbookGrid");
  if (!grid) return;

  if (!state.postcards.length) {
    grid.innerHTML =
      '<div class="empty-state">Your saved postcards will appear here.</div>';
    return;
  }

  grid.innerHTML = state.postcards
    .map(
      (card) => `
    <article class="scrapbook-card theme-${escapeHTML(card.theme || "cream")}" draggable="true" data-postcard-id="${escapeHTML(card.id)}">
      <button
        class="scrapbook-delete"
        type="button"
        data-delete-postcard="${escapeHTML(card.id)}"
        aria-label="Remove postcard"
        title="Remove postcard"
      >×</button>

      <div class="scrapbook-thumb">
        ${card.photo
          ? `<img src="${escapeHTML(card.photo)}" alt="Postcard from ${escapeHTML(card.location || "a favorite place")}" loading="lazy">`
          : "A little memory"}
      </div>
      <p>${escapeHTML(card.location || "A favorite place")}</p>
      <strong class="scrapbook-greeting">${escapeHTML(card.greeting || "Wish you were here!")}</strong>
      <small class="scrapbook-message">${escapeHTML(card.message || "")}</small>
    </article>`,
    )
    .join("");
}


function initScrapbookInteractions() {
  const grid = $("#scrapbookGrid");
  if (!grid) return;

  let draggedCardId = null;

  // Remove a postcard when its X button is clicked
  grid.addEventListener("click", (event) => {
    const deleteButton = event.target.closest("[data-delete-postcard]");
    if (!deleteButton) return;

    const id = deleteButton.dataset.deletePostcard;

    state.postcards = state.postcards.filter(
      (card) => card.id !== id
    );

    localStorage.setItem(
      "postmark-postcards",
      JSON.stringify(state.postcards)
    );

    renderScrapbook();
    showToast("Postcard removed from your scrapbook.");
  });

  // Start dragging a postcard
  grid.addEventListener("dragstart", (event) => {
    const card = event.target.closest(".scrapbook-card");
    if (!card) return;

    // Don't start dragging when clicking the delete button
    if (event.target.closest(".scrapbook-delete")) {
      event.preventDefault();
      return;
    }

    draggedCardId = card.dataset.postcardId;

    event.dataTransfer.setData("text/plain", draggedCardId);
    event.dataTransfer.effectAllowed = "move";

    card.classList.add("is-dragging");
  });

  // Allow postcards to be dropped onto other postcards
  grid.addEventListener("dragover", (event) => {
    const card = event.target.closest(".scrapbook-card");
    if (!card) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  });

  // Rearrange postcards when dropped
  grid.addEventListener("drop", (event) => {
    const targetCard = event.target.closest(".scrapbook-card");
    if (!targetCard) return;

    event.preventDefault();

    const targetId = targetCard.dataset.postcardId;
    const draggedId =
      draggedCardId || event.dataTransfer.getData("text/plain");

    if (!draggedId || draggedId === targetId) return;

    const draggedIndex = state.postcards.findIndex(
      (card) => card.id === draggedId
    );

    const targetIndex = state.postcards.findIndex(
      (card) => card.id === targetId
    );

    if (draggedIndex < 0 || targetIndex < 0) return;

    const [movedCard] = state.postcards.splice(draggedIndex, 1);

    const newTargetIndex = state.postcards.findIndex(
      (card) => card.id === targetId
    );

    state.postcards.splice(newTargetIndex, 0, movedCard);

    localStorage.setItem(
      "postmark-postcards",
      JSON.stringify(state.postcards)
    );

    renderScrapbook();
  });

  // Remove the dragging appearance when finished
  grid.addEventListener("dragend", () => {
    draggedCardId = null;
    grid.querySelectorAll(".is-dragging").forEach((card) => {
      card.classList.remove("is-dragging");
    });
  });
}


function savePostcard() {
  const card = {
    id: `postcard-${Date.now()}`,
    greeting: $("#postcardGreeting").value,
    location: $("#postcardLocation").value,
    message: $("#postcardMessage").value,
    theme: $("#postcardTheme").value,
    photo: state.postcardPhoto,
    decorations: state.postcardDecorations.map((decoration) => ({
      ...decoration,
    })),
    created: new Date().toISOString(),
  };
  state.postcards.unshift(card);
  try {
    localStorage.setItem("postmark-postcards", JSON.stringify(state.postcards));
  } catch {
    state.postcards.shift();
    $("#postcardStatus").textContent = "Storage is full. Try a smaller photo.";
    return;
  }
  renderScrapbook();
  $("#postcardStatus").textContent = "Saved to your scrapbook!";
}

async function downloadPostcard() {
  updatePostcard();
  if (!window.html2canvas) {
    $("#postcardStatus").textContent =
      "The export library did not load. Check your internet connection.";
    return;
  }
  const postcardCanvas = $("#postcardCanvas");
  postcardCanvas.classList.add("is-exporting");
  try {
    const canvas = await html2canvas(postcardCanvas, {
      scale: 2,
      backgroundColor: null,
      useCORS: true,
    });
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, "my-postcard.png");
      else $("#postcardStatus").textContent = "Could not export this postcard.";
    });
  } catch {
    $("#postcardStatus").textContent =
      "Could not export. Try using a photo saved on your device.";
  } finally {
    postcardCanvas.classList.remove("is-exporting");
  }
}

async function downloadScrapbook() {
  const canvasElement = $("#scrapbookCanvas");
  if (!window.html2canvas || !canvasElement) return;
  canvasElement.classList.add("is-exporting");
  try {
    const canvas = await html2canvas(canvasElement, {
      scale: 2,
      backgroundColor: "#f5f0e7",
      useCORS: true,
    });
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, "my-postcard-scrapbook.png");
      else showToast("Could not export the scrapbook.");
    });
  } catch {
    showToast("Could not export the scrapbook. Try again after images load.");
  } finally {
    canvasElement.classList.remove("is-exporting");
  }
}


function loadSavedPostcards() {
  try {
    state.postcards = JSON.parse(
      localStorage.getItem("postmark-postcards") || "[]"
    );

    // Give older saved postcards IDs if they don't have them
    state.postcards = state.postcards.map((card, index) => ({
      ...card,
      id: card.id || `postcard-${Date.now()}-${index}`,
    }));

    localStorage.setItem(
      "postmark-postcards",
      JSON.stringify(state.postcards)
    );

  } catch {
    state.postcards = [];
  }

  renderScrapbook();
}


async function recommendDestination(event) {
  event.preventDefault();
  const result = $("#quizResult");
  const submit = $("#quizForm button[type=submit]");
  submit.disabled = true;
  result.textContent = "Finding a destination that fits your trip...";
  const schema = {
    type: "object",
    properties: {
      city: { type: "string" },
      country: { type: "string" },
      reason: { type: "string" },
      bestTime: { type: "string" },
    },
    required: ["city", "country", "reason", "bestTime"],
    additionalProperties: false,
  };
  const answers = {
    style: $("#tripStyle").value,
    budget: $("#tripBudget").value,
    length: $("#tripLength").value,
    weather: $("#tripWeather").value,
    visitDate:
      [
        $("#tripVisitMonth").value
          ? $("#tripVisitMonth").selectedOptions[0].textContent
          : "",
        $("#tripVisitYear").value,
      ]
        .filter(Boolean)
        .join(" ") || "Flexible dates",
    companions: $("#tripCompanions").value,
  };
  try {
    const response = await fetch(`${API_BASE}/openai/responses`, {
      method: "POST",
      headers: { ...apiHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-6-luna",
        input: `Recommend one real, specific city for this traveler's next trip. Prefer a practical destination that fits the season and stated budget. Do not invent prices. Answers: ${JSON.stringify(answers)}`,
        text: {
          format: {
            type: "json_schema",
            name: "destination_recommendation",
            schema,
            strict: true,
          },
        },
      }),
    });
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? "The recommendation service is rate-limited. Try again shortly."
          : "The recommendation service is unavailable. Check your API key and try again.",
      );
    const data = await response.json();
    const recommendation = JSON.parse(data.text);
    const city = `${recommendation.city}, ${recommendation.country}`;
    const reason = String(recommendation.reason)
      .trim()
      .replace(/[.!?]+$/, "");
    localStorage.setItem(
      "postcard-recommendation",
      JSON.stringify({ ...recommendation, answers }),
    );
    result.innerHTML = `<strong>Your match: ${escapeHTML(city)}</strong><br>${escapeHTML(reason)}. Best time: ${escapeHTML(recommendation.bestTime)}. <a class="button button-dark recommendation-button" href="trip.html?destination=${encodeURIComponent(recommendation.city)}#explore">Plan this trip <span aria-hidden="true">→</span></a>`;
  } catch (error) {
    result.textContent =
      error.message || "Could not get a recommendation. Please try again.";
  } finally {
    submit.disabled = false;
  }
}

function initHomePage() {
  $("#destinationForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const city = $("#destinationInput").value.trim();
    if (city) findDestination(city, { redirect: true });
  });
  $("#presetDestinations")?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-city]");
    if (card) findDestination(card.dataset.city, { redirect: true });
  });
  $("#quizForm")?.addEventListener("submit", recommendDestination);
}

function initTripPage() {
  if (!$("#tripName")) return;
  initMap();
  $("#destinationForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const city = $("#destinationInput").value.trim();
    if (city) findDestination(city);
  });
  $("#changeDestinationButton")?.addEventListener("click", () => {
    document.body.classList.remove("has-destination");
    $(".trip-page-intro")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    $("#destinationInput")?.focus({ preventScroll: true });
  });
  $("#placeList")?.addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-place]");
    if (addButton)
      addPlace(
        state.places.find((place) => place.id === addButton.dataset.addPlace),
      );
    const reviewButton = event.target.closest("[data-place-reviews]");
    if (reviewButton) loadReviews(reviewButton.dataset.placeReviews);
  });
  document.querySelectorAll("[data-place-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll("[data-place-mode]").forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle("is-active", selected);
        tab.setAttribute("aria-pressed", String(selected));
      });
      const mode = button.dataset.placeMode;
      const heading = $(".places-header h3");
      if (heading)
        heading.textContent =
          mode === "restaurants" ? "Popular restaurants" : "Popular places";
      if (state.destination) loadPlaces(mode);
    });
  });
  $("#activityBank")?.addEventListener("click", (event) => {
    const scheduleButton = event.target.closest("[data-schedule-activity]");
    if (scheduleButton) {
      const chip = scheduleButton.closest("[data-activity-id]");
      const day = Number($("[data-bank-day]", chip)?.value) || 1;
      scheduleActivity(chip.dataset.activityId, day);
      showToast(`Added to Day ${day}.`);
      return;
    }
    const button = event.target.closest("[data-remove-activity]");
    if (!button) return;
    const id = button.dataset.removeActivity;
    state.activities = state.activities.filter((item) => item.id !== id);
    for (const day in state.schedule)
      state.schedule[day] = state.schedule[day].filter(
        (item) => item.id !== id,
      );
    renderActivityBank();
    renderSchedule();
    persistActiveTrip();
  });
  $("#daysArea")?.addEventListener("click", (event) => {
    const moveButton = event.target.closest("[data-move-scheduled]");
    if (moveButton) {
      const day = Number(moveButton.dataset.day);
      const items = state.schedule[day] || [];
      const index = items.findIndex(
        (item) => item.id === moveButton.dataset.moveScheduled,
      );
      const next = index + Number(moveButton.dataset.direction);
      if (next >= 0 && next < items.length) {
        [items[index], items[next]] = [items[next], items[index]];
        renderSchedule();
        persistActiveTrip();
      }
      return;
    }
    const button = event.target.closest("[data-remove-scheduled]");
    if (!button) return;
    const day = button.dataset.day;
    state.schedule[day] = (state.schedule[day] || []).filter(
      (item) => item.id !== button.dataset.removeScheduled,
    );
    renderSchedule();
    persistActiveTrip();
  });
  $("#daysArea")?.addEventListener("input", (event) => {
    const timeInput = event.target.closest("[data-time-id]");
    if (timeInput) {
      const item = (state.schedule[timeInput.dataset.timeDay] || []).find(
        (entry) => entry.id === timeInput.dataset.timeId,
      );
      if (item) item.time = timeInput.value;
      persistActiveTrip();
      return;
    }
    const costInput = event.target.closest("[data-cost-id]");
    if (costInput) {
      const item = (state.schedule[costInput.dataset.costDay] || []).find(
        (entry) => entry.id === costInput.dataset.costId,
      );
      if (item) item.estimatedCost = costInput.value;
      updateTotals();
      persistActiveTrip();
      return;
    }
    const input = event.target.closest("[data-note-id]");
    if (!input) return;
    const item = (state.schedule[input.dataset.noteDay] || []).find(
      (entry) => entry.id === input.dataset.noteId,
    );
    if (item) item.note = input.value;
    persistActiveTrip();
  });
  $("#daysArea")?.addEventListener("change", (event) => {
    const daySelect = event.target.closest("[data-move-day]");
    if (!daySelect) return;
    const item = (state.schedule[daySelect.dataset.fromDay] || []).find(
      (entry) => entry.id === daySelect.dataset.moveDay,
    );
    if (item)
      moveScheduledItem(
        item.id,
        Number(daySelect.dataset.fromDay),
        Number(daySelect.value),
      );
  });
  $("#addCustomActivity")?.addEventListener("click", addCustomActivity);
  $("#dayCount")?.addEventListener("change", () => {
    renderSchedule();
    persistActiveTrip();
  });
  $("#startDate")?.addEventListener("change", () => {
    renderSchedule();
    persistActiveTrip();
  });
  $("#saveTripButton")?.addEventListener("click", saveTrip);
  $("#exportTripButton")?.addEventListener("click", exportItinerary);
  const params = new URLSearchParams(location.search);
  const requestedTrip = getSavedTrips().find(
    (trip) => trip.id === params.get("tripId"),
  );
  if (requestedTrip) {
    loadTrip(requestedTrip);
  } else if (params.get("destination")) {
    state.currentTripId = null;
    state.activities = [];
    state.schedule = {};
    $("#tripName").value = "My next adventure";
    renderActivityBank();
    renderSchedule();
  } else if (params.get("new") === "1") {
    state.currentTripId = null;
    state.destination = null;
    state.activities = [];
    state.schedule = {};
    renderActivityBank();
    renderSchedule();
  } else {
    loadTrip();
  }
  renderActivityBank();
  renderSchedule();
  let destination = params.get("destination");
  if (!destination && requestedTrip)
    destination = requestedTrip.destination?.name;
  if (!destination && !params.has("new")) {
    try {
      destination = JSON.parse(
        localStorage.getItem("postcard-destination") || "null",
      )?.name;
    } catch {}
  }
  if (destination) {
    document.body.classList.add("has-destination");
    $("#changeDestinationButton")?.removeAttribute("hidden");
    $("#destinationInput").value = destination;
    findDestination(destination).then(() => {
      if (state.destination) {
        window.scrollTo({ top: 0, behavior: "instant" });
        state.map?.invalidateSize();
      }
    });
  }
}

function initKeepsakePage() {
  $("#photoUpload")?.addEventListener("change", (event) => {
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
  [
    "postcardGreeting",
    "postcardLocation",
    "postcardMessage",
    "postcardTheme",
  ].forEach((id) => $(`#${id}`)?.addEventListener("input", updatePostcard));
  $("#savePostcardButton")?.addEventListener("click", savePostcard);
  $("#downloadPostcardButton")?.addEventListener("click", downloadPostcard);
  initDecorations();
  initScrapbookInteractions();
  loadSavedPostcards();
}


document.addEventListener("DOMContentLoaded", () => {
  initSiteNavigation();
  initSavedTrips();
  initHomePage();
  initTripPage();
  initKeepsakePage();
});
