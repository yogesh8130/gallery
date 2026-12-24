const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
let QUERY_STRING; // stores URLs query part, used for lazy loading (getNextResults)
const QUERY_PARAMS = {}; // to store the query parameters in the URL
let MULTIPLIER = 1 // zoom slider value
const SELECTED_IMAGES = new Map(); // imageId => imageLink
let ALL_FILES_SELECTED = false;
let IS_MODAL_ACTIVE = false;
let SELECTION_MODE = false; // whether click opens an image or selects it
let GLOBAL_TRAVERSAL_MODE = true; // makes swipes arrow keys navigate between images as per directory structure instead of shown order
let ANIMATIONS_ENABLED = true;
let MODAL_FULLSCREEN_ENABLED = false;
let MODAL_FULLSCREEN_REQUESTED = false;
let MODAL_FULLSCREEN_PROMISE;
let MODAL_FULLSCREEN_PENDING = false;

const darkColors = ['blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chocolate', 'coral', 'cornflowerblue', 'crimson', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgreen', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darkslateblue', 'darkslategrey', 'darkviolet', 'deeppink', 'dodgerblue', 'firebrick', 'forestgreen', 'fuchsia', 'green', 'hotpink', 'indianred', 'indigo', 'lightcoral', 'magenta', 'maroon', 'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumvioletred', 'midnightblue', 'navy', 'olive', 'olivedrab', 'orangered', 'orchid', 'palevioletred', 'peru', 'purple', 'rebeccapurple', 'red', 'royalblue', 'saddlebrown', 'salmon', 'seagreen', 'sienna', 'slateblue', 'steelblue', 'teal', 'tomato', 'violet'];
MAX_HISTORY_JUMPLIST = 9;

// media query for coarse pointer devices (touch)
const COARSE_POINTER_MEDIA_QUERY = window.matchMedia('(pointer: coarse)');

function getVisibleViewportSize() {
	return {
		width: window.visualViewport?.width ?? window.innerWidth,
		height: window.visualViewport?.height ?? window.innerHeight
	};
}

// To keep track of the image being viewed in modal
let CURRENT_IMAGE_PATH;
let CURRENT_IMAGE_ID_NUM;
let LAST_SELECTED_IMAGE_INDEX;
let MAX_SELECTED_IMAGE_INDEX = -1;
let LAST_VIEWED_IMAGE_ID;

let MODAL_IMAGE;
let IS_VIEWER_ZOOMED = false;
let MODAL_ZOOM_MODE = 'fit';
let MODAL_IMAGE_SCALE = 1;
let MODAL_IMAGE_PAN_X = 0;
let MODAL_IMAGE_PAN_Y = 0;
let MODAL_PAN_INERTIA_FRAME = null;
let MODAL_IMAGE_LOAD_ID = 0;
let MODAL_GESTURE = null;
let MODAL_LAST_TAP = null;
let MODAL_TAP_TIMER = null;
let MODAL_BUTTONS_TRANSPARENCY_TIMER = null;
let MODAL_WHEEL_BURST_ACTIVE = false;
let MODAL_WHEEL_BURST_STARTED_ZOOMED = false;
let MODAL_WHEEL_BURST_TIMER = null;
let MODAL;
let MODAL_IMAGE_CONTAINER;
let MODAL_VIDEO_CONTAINER;
let MODAL_VIDEO;
let MODAL_CLOSE_BUTTON;
let MODAL_NEXT_BUTTON;
let MODAL_PREV_BUTTON;
let MODAL_NEXT_FROM_SEARCH_BUTTON;
let MODAL_PREV_FROM_SEARCH_BUTTON;
let MODAL_IS_OPENING = false;
let MODAL_BUTTONS_ENABLED_AT = 0;

let HEADER;
let HEADER_HEIGHT;

let RESULTS_CONTAINER;

let SIDEBAR;
let SIDEBAR_TOGGLE_BUTTON;

let LONG_PRESS_TIMEOUT;
const LONG_PRESS_DELAY = 200; // mouse
// FIX: 200ms made every slightly slow tap on a thumbnail count as a long press (select / context menu)
// instead of opening the image. Touch gets a longer delay.
const LONG_PRESS_DELAY_TOUCH = 350;
// a finger always wobbles a little; movement beyond this cancels a pending long press
const LONG_PRESS_MOVE_TOLERANCE = 10;
const DOUBLE_TAP_TIMEOUT = 200;
const DOUBLE_CLICK_TIMEOUT = 150;
const SWIPE_THRESHOLD = 50;
const SPEEDUP_RATE = 4;
let GALLERY_SEARCH_GESTURE = null;
let GALLERY_SEARCH_ACTION_OPTION = null;
let GALLERY_SEARCH_ACTION_POPUP = null;
let GALLERY_SEARCH_ACTION_HIDE_TIMER = null;
let GALLERY_SEARCH_ACTION_SHOW_TIMER = null;
let GALLERY_SEARCH_ACTION_PENDING_OPTION = null;
// FIX: element -> timestamp until which its next click is a ghost click (was a WeakSet cleared with setTimeout 0,
// which fires BEFORE the click that touch browsers dispatch after pointerup, so the click slipped through)
const GALLERY_SUPPRESSED_CLICKS = new WeakMap();
const GALLERY_CLICK_SUPPRESS_MS = 800;

// ---------------------------------------------------------------------------
// FIX: global ghost-click guard.
// Touch browsers dispatch `click` AFTER pointerup, hit-tested at the finger position at that moment. When pointerup
// itself opens/closes UI (opens the modal, shows a context menu, ...) that click lands on whatever is now under the
// finger (modal buttons, menu items, search labels) and triggers a second action from a single touch.
// This listener is registered first and in the capture phase so it runs before every other click handler.
// A new pointerdown always ends the guard, so a deliberate next tap is never swallowed.
// Only trusted (real user) clicks are suppressed, programmatic .click() calls are untouched.
// ---------------------------------------------------------------------------
let GHOST_CLICK_GUARD_UNTIL = 0;
let GHOST_CLICK_GUARD_PENDING = false;

// call from a pointerup handler (or anywhere the pointer is already released)
function suppressGhostClicks(duration = 450) {
	GHOST_CLICK_GUARD_UNTIL = performance.now() + duration;
}

// call while the finger is still down (e.g. from a long-press timer); the guard starts when the pointer is released
function suppressGhostClicksAfterRelease() {
	GHOST_CLICK_GUARD_PENDING = true;
}

document.addEventListener('pointerdown', () => {
	GHOST_CLICK_GUARD_UNTIL = 0;
	GHOST_CLICK_GUARD_PENDING = false;
}, true);
['pointerup', 'pointercancel'].forEach(type => {
	document.addEventListener(type, () => {
		if (!GHOST_CLICK_GUARD_PENDING) return;
		GHOST_CLICK_GUARD_PENDING = false;
		suppressGhostClicks();
	}, true);
});
document.addEventListener('click', event => {
	if (!event.isTrusted || performance.now() >= GHOST_CLICK_GUARD_UNTIL) return;
	GHOST_CLICK_GUARD_UNTIL = 0;
	event.preventDefault();
	event.stopImmediatePropagation();
}, true);

// FIX: while a View Transition runs, the transition overlay sits on top of the page and swallows every touch until the
// animation ends ("touches only start working after a moment" after opening / closing the modal).
// Let touches fall through to the real elements underneath.
(function allowInputDuringViewTransitions() {
	const style = document.createElement('style');
	style.textContent = '::view-transition { pointer-events: none; }';
	(document.head || document.documentElement).appendChild(style);
})();

const PRELOAD_CACHE = new Map(); // to keep next images pre-loaded
const MODAL_NEIGHBOR_CACHE = new Map();
const MAX_PRELOAD = 5;
function getPreloadKey(path) {
	return new URL(path, window.location.href).href;
}

function cachePreloadedImage(path, image) {
	const key = getPreloadKey(path);
	PRELOAD_CACHE.delete(key);
	PRELOAD_CACHE.set(key, image);
	while (PRELOAD_CACHE.size > MAX_PRELOAD) {
		PRELOAD_CACHE.delete(PRELOAD_CACHE.keys().next().value);
	}
	return key;
}

function preloadImage(path) {
	const key = getPreloadKey(path);
	if (PRELOAD_CACHE.has(key)) {
		const cachedImage = PRELOAD_CACHE.get(key);
		if (cachedImage._decodePromise) return cachedImage._decodePromise;
		if (cachedImage.complete && cachedImage.naturalWidth) {
			cachedImage._decodePromise = Promise.resolve(cachedImage);
			return cachedImage._decodePromise;
		}
		PRELOAD_CACHE.delete(key);
	}

	const img = new Image();
	img.decoding = 'async';
	cachePreloadedImage(path, img);
	img.src = path;

	img._decodePromise = (img.decode ? img.decode() : new Promise((resolve, reject) => {
		img.onload = resolve;
		img.onerror = reject;
	})).then(() => {
		return img;
	}).catch(error => {
		PRELOAD_CACHE.delete(key);
		throw error;
	});
	return img._decodePromise;
}

function normalizeModalPath(path) {
	return path.replace(origin, '').replace(/^\//, '');
}

function getModalNeighbors(path) {
	const key = normalizeModalPath(path);
	if (!MODAL_NEIGHBOR_CACHE.has(key)) {
		MODAL_NEIGHBOR_CACHE.set(key, { next: null, previous: null });
	}
	return MODAL_NEIGHBOR_CACHE.get(key);
}

function cacheModalNeighbor(path, direction, neighborPath, shouldPreload = true) {
	if (!path || !neighborPath) return;
	getModalNeighbors(path)[direction] = neighborPath;
	if (shouldPreload && isImage(neighborPath)) preloadImage(neighborPath).catch(console.error);
}

function getModalNeighbor(path, direction) {
	const neighbors = getModalNeighbors(path);
	if (neighbors[direction]) return Promise.resolve(neighbors[direction]);
	const promiseKey = `${direction}Promise`;
	if (neighbors[promiseKey]) return neighbors[promiseKey];

	const url = new URL(`/${direction}`, window.location.origin);
	url.searchParams.set('currentImagePath', normalizeModalPath(path));
	url.searchParams.set('skipVideos', 'true');
	neighbors[promiseKey] = fetch(url)
		.then(response => {
			if (!response.ok) throw new Error(`Could not load ${direction} image`);
			return response.json();
		})
		.then(data => {
			const neighborPath = data[`${direction}ImagePath`];
			cacheModalNeighbor(path, direction, neighborPath);
			return neighborPath;
		})
		.finally(() => {
			neighbors[promiseKey] = null;
		});
	return neighbors[promiseKey];
}

function preloadNeighbors(direction = null, path = CURRENT_IMAGE_PATH) {
	if (!path) return;
	const directions = direction ? [direction] : ['next', 'previous'];
	directions.forEach(neighborDirection => {
		getModalNeighbor(path, neighborDirection).catch(console.error);
	});
}

function isImage(path) {
	return !path.match(/\.(mp4|mkv|webm)$/i);
}

let SIDEBAR_PINNED;
// load state from local storage and if not found then session storage and if still not found then default to false
if (sessionStorage.getItem('sidebarPinned') != null) {
	// load boolean properly from session storage
	SIDEBAR_PINNED = JSON.parse(sessionStorage.getItem('sidebarPinned'));
} else if (localStorage.getItem('sidebarPinned') != null) {
	SIDEBAR_PINNED = JSON.parse(localStorage.getItem('sidebarPinned'));
} else {
	SIDEBAR_PINNED = false;
}

function pinSidebar() {
	const pinSidebarCheckbox = document.getElementById('pinSidebarCheckbox');
	SIDEBAR_PINNED = pinSidebarCheckbox.checked;
	// save state to local storage and session storage
	localStorage.setItem('sidebarPinned', SIDEBAR_PINNED);
	sessionStorage.setItem('sidebarPinned', SIDEBAR_PINNED);

	const mainDiv = document.querySelector('.mainDiv');
	if (SIDEBAR_PINNED) {
		mainDiv.classList.add('pinned');
	} else {
		mainDiv.classList.remove('pinned');
	}
}

function setGlobalTraversalMode(event, globalTraversalModeCheckbox) {
	if (globalTraversalModeCheckbox.checked) {
		GLOBAL_TRAVERSAL_MODE = true;
	} else {
		GLOBAL_TRAVERSAL_MODE = false;
	}
	localStorage.setItem('globalTraversalMode', GLOBAL_TRAVERSAL_MODE);
	sessionStorage.setItem('globalTraversalMode', GLOBAL_TRAVERSAL_MODE);
}

function toggleAnimations(event, animationsCheckbox) {
	if (animationsCheckbox.checked) {
		ANIMATIONS_ENABLED = true;
	} else {
		ANIMATIONS_ENABLED = false;
	}
	localStorage.setItem('animationsEnabled', ANIMATIONS_ENABLED);
	sessionStorage.setItem('animationsEnabled', ANIMATIONS_ENABLED);
}

function toggleGalleryDetails(galleryDetailsCheckbox) {
	const showDetailsBelowThumbnails = galleryDetailsCheckbox.checked;
	document.body.classList.toggle('galleryDetailsOnTap', !showDetailsBelowThumbnails);
	localStorage.setItem('galleryDetailsEnabled', showDetailsBelowThumbnails);
	sessionStorage.setItem('galleryDetailsEnabled', showDetailsBelowThumbnails);
}

function toggleTransparency(transparencyCheckbox) {
	const transparencyEnabled = transparencyCheckbox.checked;
	document.documentElement.classList.toggle('noTransparency', !transparencyEnabled);
	localStorage.setItem('transparencyEnabled', transparencyEnabled);
	sessionStorage.setItem('transparencyEnabled', transparencyEnabled);
}

function toggleModalFullscreen(event, fullscreenCheckbox) {
	MODAL_FULLSCREEN_ENABLED = fullscreenCheckbox.checked;
	localStorage.setItem('modalFullscreenEnabled', MODAL_FULLSCREEN_ENABLED);
	sessionStorage.setItem('modalFullscreenEnabled', MODAL_FULLSCREEN_ENABLED);

	if (MODAL_FULLSCREEN_ENABLED && IS_MODAL_ACTIVE) {
		requestModalFullscreen();
	} else if (!MODAL_FULLSCREEN_ENABLED && !MODAL_IS_CLOSING) {
		exitModalFullscreen();
	}
}

function requestModalFullscreen() {
	if (MODAL_FULLSCREEN_PENDING) return MODAL_FULLSCREEN_PROMISE;
	if (!MODAL_FULLSCREEN_ENABLED || document.fullscreenElement || !MODAL?.requestFullscreen) return Promise.resolve(false);

	MODAL_FULLSCREEN_REQUESTED = true;
	MODAL_FULLSCREEN_PENDING = true;
	MODAL_FULLSCREEN_PROMISE = MODAL.requestFullscreen().then(() => {
		MODAL_FULLSCREEN_PENDING = false;
		if ((!IS_MODAL_ACTIVE && !MODAL_OPEN_PENDING) || !MODAL_FULLSCREEN_ENABLED) exitModalFullscreen();
		return true;
	}).catch(() => {
		MODAL_FULLSCREEN_PENDING = false;
		MODAL_FULLSCREEN_REQUESTED = false;
		return false;
	});
	return MODAL_FULLSCREEN_PROMISE;
}
let MODAL_IS_CLOSING = false;
let MODAL_OPEN_PENDING = false;

function exitModalFullscreen() {
	if (!MODAL_FULLSCREEN_REQUESTED) return Promise.resolve();

	let exitPromise = Promise.resolve();
	if (document.fullscreenElement === MODAL) {
		exitPromise = document.exitFullscreen().catch(() => {});
	}
	if (!MODAL_FULLSCREEN_PENDING) MODAL_FULLSCREEN_REQUESTED = false;
	return exitPromise;
}

function closeCustomSuggestions(input) {
	const listbox = input.parentElement.querySelector('.customSuggestions');
	listbox.hidden = true;
	input.setAttribute('aria-expanded', 'false');
	input.removeAttribute('aria-activedescendant');
	input._activeSuggestionIndex = -1;
}

function selectCustomSuggestion(input, option) {
	input.value = option.dataset.value;
	closeCustomSuggestions(input);
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

function renderCustomSuggestions(input, suggestions) {
	const listbox = input.parentElement.querySelector('.customSuggestions');
	listbox.replaceChildren();
	input._activeSuggestionIndex = -1;

	suggestions.forEach((value, index) => {
		const option = document.createElement('button');
		option.type = 'button';
		option.id = `${listbox.id}-option-${index}`;
		option.className = 'customSuggestionOption';
		option.setAttribute('role', 'option');
		option.setAttribute('aria-selected', 'false');
		option.dataset.value = value;
		option.textContent = value;
		listbox.appendChild(option);
	});

	listbox.hidden = suggestions.length === 0;
	input.setAttribute('aria-expanded', String(suggestions.length > 0));
}

function updateSuggestedFolders(input) {
	input.value = input.value.replace(/\//g, '\\');
	closeCustomSuggestions(input);
	clearTimeout(input._suggestionTimeout);
	const requestId = (input._suggestionRequestId || 0) + 1;
	input._suggestionRequestId = requestId;
	input._suggestionTimeout = setTimeout(() => {
		const url = new URL(input.dataset.suggestionsUrl, window.location.origin);
		url.searchParams.set(input.dataset.suggestionsParam || 'folderHint', input.value.trim());

		fetch(url)
			.then(response => response.json())
			.then(suggestions => {
				if (input._suggestionRequestId === requestId) {
					renderCustomSuggestions(input, suggestions);
				}
			})
			.catch(console.error);
	}, 300);
}

function setupCustomSuggestions() {
	document.querySelectorAll('#sidebar [data-suggestions-url]').forEach((input, index) => {
		const listbox = input.parentElement.querySelector('.customSuggestions');
		listbox.id = `customSuggestions-${index}`;
		input.setAttribute('role', 'combobox');
		input.setAttribute('aria-autocomplete', 'list');
		input.setAttribute('aria-controls', listbox.id);
		input.setAttribute('aria-expanded', 'false');

		input.addEventListener('input', () => updateSuggestedFolders(input));
		input.addEventListener('keydown', event => {
			const options = listbox.querySelectorAll('.customSuggestionOption');
			if (event.key === 'Escape') {
				closeCustomSuggestions(input);
			} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				if (!options.length || listbox.hidden) return;
				event.preventDefault();
				const direction = event.key === 'ArrowDown' ? 1 : -1;
				const currentIndex = input._activeSuggestionIndex;
				const nextIndex = currentIndex === -1
					? (direction > 0 ? 0 : options.length - 1)
					: (currentIndex + direction + options.length) % options.length;
				options.forEach(option => option.setAttribute('aria-selected', 'false'));
				input._activeSuggestionIndex = nextIndex;
				options[nextIndex].setAttribute('aria-selected', 'true');
				input.setAttribute('aria-activedescendant', options[nextIndex].id);
				options[nextIndex].scrollIntoView({ block: 'nearest' });
			} else if (event.key === 'Enter' && input._activeSuggestionIndex >= 0) {
				event.preventDefault();
				selectCustomSuggestion(input, options[input._activeSuggestionIndex]);
			}
		});

		listbox.addEventListener('pointerdown', event => event.preventDefault());
		listbox.addEventListener('click', event => {
			const option = event.target.closest('.customSuggestionOption');
			if (option) selectCustomSuggestion(input, option);
		});
		input.addEventListener('blur', () => setTimeout(() => closeCustomSuggestions(input), 0));
	});
}

function buildTree(paths) {
	const root = {};

	paths.forEach(path => {
		const parts = path.split("\\");
		let current = root;

		parts.forEach(part => {
			if (!current[part]) {
				current[part] = {};
			}
			current = current[part];
		});
	});

	return root;
}

let ACTIVE_FOLDER_NODE;
let MAX_FOLDER_NAME_LENGTH_MATCHED = 0;
function renderTree(tree, parentPath = "", currentPath = "") {
	const ul = document.createElement("ul");

	Object.keys(tree)
		.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
		.forEach(folder => {
			const li = document.createElement("li");

			const fullPath = parentPath ? `${parentPath}\\${folder}` : folder;
			const hasChildren = Object.keys(tree[folder]).length > 0;

			const label = document.createElement("div");
			label.classList.add("folder-label");

			const link = document.createElement("a");
			link.href = `/search?&searchText=\\images\\${encodeURIComponent(fullPath)}\\`;
			link.dataset.folderPath = `\\images\\${fullPath}\\`;
			// link.target = "_blank"; // open in new tab
			link.textContent = folder;
			link.classList.add("folder-link");
			link.classList.add("recursive");
			label.appendChild(link);

			const nonRecursiveLink = document.createElement("a");
			nonRecursiveLink.href = `/search?&searchText=\\images\\${encodeURIComponent(fullPath)}`;
			nonRecursiveLink.dataset.folderPath = `\\images\\${fullPath}`;
			nonRecursiveLink.textContent = '\\';
			nonRecursiveLink.classList.add("folder-link");
			nonRecursiveLink.classList.add("non-recursive");
			label.appendChild(nonRecursiveLink);

			let children;
			if (hasChildren) {
				label.classList.add("collapsible");

				children = renderTree(tree[folder], fullPath, currentPath);

				// expand ONLY if current path is inside this branch
				const shouldExpand =
					currentPath === fullPath ||
					currentPath.startsWith(fullPath + "\\");

				if (!shouldExpand) {
					children.classList.add("collapsed");
				} else {
					label.classList.add("open");
				}

				li.appendChild(label);
				li.appendChild(children);
			} else {
				label.classList.add("leaf");
				li.appendChild(label);
			}

			if (currentPath.startsWith(fullPath) && fullPath.length > MAX_FOLDER_NAME_LENGTH_MATCHED) {
				MAX_FOLDER_NAME_LENGTH_MATCHED = fullPath.length;
				ACTIVE_FOLDER_NODE = label;
			}

			ul.appendChild(li);
		});

	return ul;
}

function refreshDirectoryTree() {
	fetch("/folderPaths")
		.then(res => res.json())
		.then(paths => {
			const treeData = buildTree(paths);
			const container = document.getElementById("folderTree");

			const urlParams = new URLSearchParams(window.location.search);
			const currentFolder = urlParams.get('searchText').trim().replace(/^\\images\\/, '');

			container.innerHTML = "";
			container.appendChild(
				renderTree(treeData, "", currentFolder)
			);
			ACTIVE_FOLDER_NODE?.classList.add("currentPath");
			document.querySelector('.currentPath')?.scrollIntoView({ block: "center", container: "nearest" });
		});
}

function showFolderTreeContextMenu(folderLabel, x, y) {
	const folderLink = folderLabel.querySelector('.folder-link.recursive');
	if (!folderLink) return;

	let menu = document.getElementById('folderTreeContextMenu');
	if (!menu) {
		menu = document.createElement('div');
		menu.id = 'folderTreeContextMenu';
		menu.className = 'folderTreeContextMenu';
		menu.setAttribute('role', 'menu');
		document.body.appendChild(menu);
	}

	const createMenuButton = (text, onClick) => {
		const button = document.createElement('button');
		button.type = 'button';
		button.setAttribute('role', 'menuitem');
		button.textContent = text;
		button.addEventListener('click', onClick);
		return button;
	};
	const copyButton = (text, value, type) => {
		const button = createMenuButton(text, event => copyGalleryLabel(event.currentTarget));
		button.dataset.copyText = value;
		button.dataset.gallerySearchLabel = type;
		return button;
	};
	const filter = folderLink.dataset.folderPath.replace(/\\/g, '/');
	const playFolderButton = createMenuButton('Play videos in this folder', () => {
		window.open(`/vid?${new URLSearchParams({ filter })}`, '_blank', 'noopener');
	});
	menu.replaceChildren(
		playFolderButton,
		copyButton('Copy folder name', folderLink.textContent, 'filename'),
		copyButton('Copy full folder path', folderLink.dataset.folderPath, 'path')
	);
	menu.hidden = false;
	menu.style.left = `${x}px`;
	menu.style.top = `${y}px`;
	const bounds = menu.getBoundingClientRect();
	const viewport = getVisibleViewportSize();
	menu.style.left = `${Math.max(8, Math.min(x, viewport.width - bounds.width - 8))}px`;
	menu.style.top = `${Math.max(8, Math.min(y, viewport.height - bounds.height - 8))}px`;
}

function getModalFitScale() {
	if (!MODAL_IMAGE?.naturalWidth || !MODAL_IMAGE?.naturalHeight) return 1;
	return Math.min(
		MODAL_IMAGE_CONTAINER.clientWidth / MODAL_IMAGE.naturalWidth,
		MODAL_IMAGE_CONTAINER.clientHeight / MODAL_IMAGE.naturalHeight
	);
}

function getModalActualScale() {
	return 1 / (window.devicePixelRatio || 1);
}

function getModalPanLimits() {
	const width = MODAL_IMAGE.naturalWidth * MODAL_IMAGE_SCALE;
	const height = MODAL_IMAGE.naturalHeight * MODAL_IMAGE_SCALE;
	return {
		x: Math.max(0, (width - MODAL_IMAGE_CONTAINER.clientWidth) / 2),
		y: Math.max(0, (height - MODAL_IMAGE_CONTAINER.clientHeight) / 2)
	};
}

function renderModalImage() {
	if (!MODAL_IMAGE?.naturalWidth) return;
	MODAL_IMAGE.style.width = `${MODAL_IMAGE.naturalWidth}px`;
	MODAL_IMAGE.style.height = `${MODAL_IMAGE.naturalHeight}px`;
	const panLimits = getModalPanLimits();
	MODAL_IMAGE_PAN_X = Math.max(-panLimits.x, Math.min(panLimits.x, MODAL_IMAGE_PAN_X));
	MODAL_IMAGE_PAN_Y = Math.max(-panLimits.y, Math.min(panLimits.y, MODAL_IMAGE_PAN_Y));
	MODAL_IMAGE.style.transform = `translate(-50%, -50%) translate(${MODAL_IMAGE_PAN_X}px, ${MODAL_IMAGE_PAN_Y}px) scale(${MODAL_IMAGE_SCALE})`;
	IS_VIEWER_ZOOMED = MODAL_ZOOM_MODE !== 'fit';
	MODAL?.classList.toggle('zoomed', IS_VIEWER_ZOOMED);
	MODAL?.querySelectorAll('.modalNavigationButtonContainer .modalButton').forEach(button => {
		button.setAttribute('aria-disabled', String(IS_VIEWER_ZOOMED));
	});
}

function cancelModalPanInertia() {
	if (MODAL_PAN_INERTIA_FRAME !== null) {
		cancelAnimationFrame(MODAL_PAN_INERTIA_FRAME);
		MODAL_PAN_INERTIA_FRAME = null;
	}
}

function startModalPanInertia(velocityX, velocityY) {
	cancelModalPanInertia();
	let previousTime = performance.now();
	const animate = now => {
		const elapsed = Math.min(32, now - previousTime);
		previousTime = now;
		const previousPanX = MODAL_IMAGE_PAN_X;
		const previousPanY = MODAL_IMAGE_PAN_Y;
		MODAL_IMAGE_PAN_X += velocityX * elapsed;
		MODAL_IMAGE_PAN_Y += velocityY * elapsed;
		renderModalImage();
		if (MODAL_IMAGE_PAN_X !== previousPanX + velocityX * elapsed) velocityX = 0;
		if (MODAL_IMAGE_PAN_Y !== previousPanY + velocityY * elapsed) velocityY = 0;
		const decay = Math.exp(-elapsed / 180);
		velocityX *= decay;
		velocityY *= decay;
		if (Math.hypot(velocityX, velocityY) < 0.02) {
			MODAL_PAN_INERTIA_FRAME = null;
			return;
		}
		MODAL_PAN_INERTIA_FRAME = requestAnimationFrame(animate);
	};
	MODAL_PAN_INERTIA_FRAME = requestAnimationFrame(animate);
}

function setModalZoomMode(mode) {
	const fitScale = getModalFitScale();
	const fillScale = Math.max(
		MODAL_IMAGE_CONTAINER.clientWidth / MODAL_IMAGE.naturalWidth,
		MODAL_IMAGE_CONTAINER.clientHeight / MODAL_IMAGE.naturalHeight
	);
	MODAL_ZOOM_MODE = mode;
	MODAL_IMAGE_SCALE = mode === 'fit' ? fitScale : mode === 'fill' ? fillScale : getModalActualScale();
	MODAL_IMAGE_PAN_X = 0;
	MODAL_IMAGE_PAN_Y = 0;
	renderModalImage();
}

function cycleModalZoomMode() {
	const nextMode = MODAL_ZOOM_MODE === 'fit' ? 'fill' : MODAL_ZOOM_MODE === 'fill' ? 'actual' : 'fit';
	setModalZoomMode(nextMode);
}

function setModalImageScale(scale, anchorX, anchorY, baseScale = MODAL_IMAGE_SCALE, basePanX = MODAL_IMAGE_PAN_X, basePanY = MODAL_IMAGE_PAN_Y) {
	const fitScale = getModalFitScale();
	const fillScale = Math.max(
		MODAL_IMAGE_CONTAINER.clientWidth / MODAL_IMAGE.naturalWidth,
		MODAL_IMAGE_CONTAINER.clientHeight / MODAL_IMAGE.naturalHeight
	);
	MODAL_IMAGE_SCALE = Math.max(fitScale, Math.min(Math.max(1, fillScale) * 8, scale));
	const scaleRatio = MODAL_IMAGE_SCALE / baseScale;
	const containerRect = MODAL_IMAGE_CONTAINER.getBoundingClientRect();
	const offsetX = (anchorX ?? containerRect.left + containerRect.width / 2) - (containerRect.left + containerRect.width / 2);
	const offsetY = (anchorY ?? containerRect.top + containerRect.height / 2) - (containerRect.top + containerRect.height / 2);
	MODAL_IMAGE_PAN_X = offsetX - (offsetX - basePanX) * scaleRatio;
	MODAL_IMAGE_PAN_Y = offsetY - (offsetY - basePanY) * scaleRatio;
	MODAL_ZOOM_MODE = Math.abs(MODAL_IMAGE_SCALE - fitScale) < fitScale * 0.005 ? 'fit' : 'custom';
	if (MODAL_ZOOM_MODE === 'fit') {
		MODAL_IMAGE_SCALE = fitScale;
		MODAL_IMAGE_PAN_X = 0;
		MODAL_IMAGE_PAN_Y = 0;
	}
	renderModalImage();
}

function loadModalImage(src) {
	const loadId = ++MODAL_IMAGE_LOAD_ID;
	MODAL_IMAGE.style.visibility = 'hidden';
	preloadImage(src).then(image => {
		if (loadId !== MODAL_IMAGE_LOAD_ID) return;
		image.className = 'modalViewerImage';
		image.draggable = false;
		image.style.visibility = 'visible';
		MODAL_IMAGE_CONTAINER.replaceChildren(image);
		MODAL_IMAGE = image;
		cachePreloadedImage(src, image);
		setModalZoomMode('fit');
	}).catch(error => {
		if (loadId === MODAL_IMAGE_LOAD_ID) console.error(`Error loading modal image: ${src}`, error);
	});
}

function installGalleryImageInModal(src, image) {
	MODAL_IMAGE_LOAD_ID++;
	const galleryCopy = image.cloneNode(false);
	galleryCopy.style.viewTransitionName = '';
	image.replaceWith(galleryCopy);
	image.removeAttribute('id');
	image.style.viewTransitionName = '';
	image.className = 'modalViewerImage';
	image.draggable = false;
	image.style.visibility = 'visible';
	MODAL_IMAGE_CONTAINER.replaceChildren(image);
	MODAL_IMAGE = image;
	cachePreloadedImage(src, image);
	setModalZoomMode('fit');
}

function udpateSelectedFilesCount() {
	const selectedFilesCount = document.getElementById("selectedFilesCount");
	const selectedImagesCount = SELECTED_IMAGES.size;
	const selectionCountText = `${selectedImagesCount}`

	selectedFilesCount.textContent = selectionCountText;
	const resultsSelectedFilesCount = document.getElementById("resultsSelectedFilesCount");
	resultsSelectedFilesCount.textContent = selectionCountText;
	document.getElementById("resultsSelectionControls").hidden = selectedImagesCount === 0;
}

let SCROLL_Y_BEFORE_FULLSCREEN = 0;
function openFullscreen(video) {
	SCROLL_Y_BEFORE_FULLSCREEN = window.scrollY;
	if (video.requestFullscreen) {
		video.requestFullscreen();
	} else if (video.webkitEnterFullscreen) {
		video.webkitEnterFullscreen();
	}
}

function updateHistoryButtons(argument, operation) {
	const validOperationsForHistory = [
		'appendToName',
		'prependToName',
		'removeFromName',
		'moveFiles'
	];

	// Utilities

	function normalizeArgument(arg) {
		return arg.replace('000\\00FIN\\', '');
	}

	function getButtonLabel(arg) {
		const clean = normalizeArgument(arg);
		return clean.length > 50
			? `${clean.slice(0, 25)}...${clean.slice(-25)}`
			: clean;
	}

	function getHistoryMap(operation) {
		return JSON.parse(
			localStorage.getItem(`${operation}History`)
		) || {};
	}

	function saveHistoryMap(operation, map) {
		localStorage.setItem(
			`${operation}History`,
			JSON.stringify(map)
		);
	}

	function flashButton(button, className, duration = 1000) {
		button.classList.remove('flash-green', 'flash-red');
		void button.offsetWidth; // force reflow
		button.classList.add(className);
		setTimeout(() => button.classList.remove(className), duration);
	}

	// Storage logic (LFU)

	function incrementClickCount(operation, argument) {
		const map = getHistoryMap(operation);
		if (!map[argument]) map[argument] = { clicks: 0 };
		map[argument].clicks = map[argument].clicks + 3;
		saveHistoryMap(operation, map);
	}

	function evictLeastUsed(operation, map) {
		const entries = Object.entries(map);
		if (!entries.length) return null;

		entries.sort((a, b) => {
			const diff = a[1].clicks - b[1].clicks;
			return diff;
		});

		const [removedArg] = entries[0];

		delete map[removedArg];

		// reduce all by 1, else highly clicked entries are never evicted
		for (const key in map) {
			map[key].clicks = map[key].clicks - 1;
		}

		saveHistoryMap(operation, map);
		return removedArg;
	}

	// DOM helpers

	function createButton(argument, operation) {
		const entry = document.createElement('div');
		entry.classList.add('historyEntry');
		entry.dataset.argumentString = argument;

		const button = document.createElement('button');
		button.dataset.argumentString = argument;
		button.dataset.operation = operation;
		button.title = argument;
		button.textContent = getButtonLabel(argument);
		button.classList.add(`${operation}Button`, 'historyButton');
		button.style.borderLeft = `3px solid ${getRandom(darkColors)}`;

		button.addEventListener('click', (event) => {
			const btn = event.currentTarget;
			const op = btn.dataset.operation;
			const arg = btn.dataset.argumentString;

			document.getElementById(`${op}Input`).value = arg;
			moveRenameFiles(op);

			incrementClickCount(op, arg);
			flashButton(btn, 'flash-red');
		});

		const deleteButton = document.createElement('button');
		deleteButton.type = 'button';
		deleteButton.classList.add('historyDeleteButton');
		deleteButton.textContent = 'X';
		deleteButton.title = `Remove "${argument}" from history`;
		deleteButton.setAttribute('aria-label', `Remove "${argument}" from history`);
		deleteButton.addEventListener('click', () => {
			const map = getHistoryMap(operation);
			delete map[argument];
			saveHistoryMap(operation, map);
			entry.remove();
		});

		entry.append(button, deleteButton);
		return entry;
	}

	function upsertButton(argument, operation) {
		const container = document.getElementById(`${operation}History`);
		if (!container) return;

		let entry = container.querySelector(
			`.historyEntry[data-argument-string="${CSS.escape(argument)}"]`
		);

		if (!entry) {
			entry = createButton(argument, operation);
			container.appendChild(entry);
			flashButton(entry.querySelector('.historyButton'), 'flash-green');
		} else {
			flashButton(entry.querySelector('.historyButton'), 'flash-red');
			incrementClickCount(operation, argument);
		}

		// const map = getHistoryMap(operation);

		// Alphabetical visual order
		Array.from(container.children)
			.sort((a, b) =>
				a.dataset.argumentString.localeCompare(
					b.dataset.argumentString,
					undefined,
					{ sensitivity: 'base' }
				)
			)
			.forEach(btn => container.appendChild(btn));


		// Order by click count from the map
		// Array.from(container.children)
		// 	.sort((a, b) => {
		// 		const diff = map[a.dataset.argumentString].clicks - map[b.dataset.argumentString].clicks;
		// 		return -diff;
		// 	})
		// 	.forEach(btn => container.appendChild(btn));
	}

	// INITIAL LOAD

	if (!argument) {
		for (const op of validOperationsForHistory) {
			const map = getHistoryMap(op);

			Object.keys(map)
				.sort((a, b) =>
					a.localeCompare(b, undefined, { sensitivity: 'base' })
				)
				.forEach(arg => upsertButton(arg, op));
		}
		return;
	}

	// UPDATE FLOW

	const map = getHistoryMap(operation);

	const isNew = !map[argument];
	if (isNew) {
		while (Object.keys(map).length > MAX_HISTORY_JUMPLIST) {
			const removed = evictLeastUsed(operation, map);
			document.querySelector(
				`#${operation}History .historyEntry[data-argument-string="${CSS.escape(removed)}"]`
			)?.remove();
		}

		map[argument] = { clicks: 0 };
	}

	saveHistoryMap(operation, map);
	upsertButton(argument, operation);
}

function clearHistory() {
	localStorage.removeItem('appendToNameHistory');
	localStorage.removeItem('prependToNameHistory');
	localStorage.removeItem('removeFromNameHistory');
	localStorage.removeItem('moveFilesHistory');

	document.querySelectorAll('.historyButtonsContainer').forEach(container => {
		container.innerHTML = '';
	});
}

document.addEventListener('fullscreenchange', restoreScroll);
document.addEventListener('webkitfullscreenchange', restoreScroll);
document.addEventListener('fullscreenchange', () => {
	if (MODAL_FULLSCREEN_REQUESTED && IS_MODAL_ACTIVE && document.fullscreenElement !== MODAL) {
		closeModal();
	}
});

function restoreScroll() {
	const lastViewedImage = document.getElementById(LAST_VIEWED_IMAGE_ID);
	if (lastViewedImage) {
		lastViewedImage.scrollIntoView({
			block: "center",
			inline: "nearest"
		});
	}
}

function updateModalImageDetails(imageId) {
	const imageIdNum = parseInt(imageId.toString().replace('image', ''));
	const modalImageDetails = document.querySelector('.modalImageDetails');
	const imageDetails = document.querySelector(`#result${imageIdNum} .imageSidebar`);
	const modalImageCounter = document.getElementById('modalImageCounter');

	modalImageDetails.innerHTML = imageDetails.innerHTML;
	modalImageCounter.textContent = `${imageIdNum + 1}/${document.getElementById('resultsData').dataset.totalResultCount}`;
}

function toggleModalControlsTransparency() {
	const modalButtons = document.querySelectorAll('.modalButton');
	modalButtons.forEach(button => {
		button.classList.remove('transparent');
	});
	document.querySelector('.modalImageDetails').classList.toggle('transparent');
	document.getElementById('modalImageCounter').classList.toggle('transparent');
	clearTimeout(MODAL_BUTTONS_TRANSPARENCY_TIMER);
	MODAL_BUTTONS_TRANSPARENCY_TIMER = setTimeout(() => {
		modalButtons.forEach(button => {
			button.classList.add('transparent');
		});
	}, 300);
}

function resultsContainerLongPressHandler(event) {
	console.log('resultsContainerLongPressHandler(), eventType: ', event.type);

	if (event.target.classList.contains('imageFile')
		|| (event.target.classList.contains('videoFile') && event.target.paused)) {
		// if image already selected then deselect
		if (event.target.classList.contains('selectedImage')) {
			deselectImage(event.target);
		}
		// select the range of images if there is a last selected image
		else if (LAST_SELECTED_IMAGE_INDEX > -1) {
			handleRangeSelection(event.target);
		}
		// if no image selected before then select first image
		else if (!LAST_SELECTED_IMAGE_INDEX) {
			selectImage(event.target)
		}
	}
}

function closeGalleryContextMenu() {
	const overlay = document.querySelector('.galleryContextMenuOverlay');
	if (!overlay) return;
	overlay._cleanup?.();
	overlay.remove();
}

function downloadGalleryImage(imagePath) {
	const normalizedPath = imagePath.replace(/\\/g, '/').replace(/^\/+/, '');
	const downloadLink = document.createElement('a');
	downloadLink.href = `/${normalizedPath.split('/').map(encodeURIComponent).join('/')}`;
	downloadLink.download = normalizedPath.split('/').pop();
	document.body.appendChild(downloadLink);
	downloadLink.click();
	downloadLink.remove();
}

function showGalleryContextMenu(resultFile, openingPointer, imageDetailsOverride = null, imagePathOverride = null, imageIdOverride = null, hideSelectImage = false) {
	closeGalleryContextMenu();
	// FIX: a gesture left over from tapping a label in the previous menu could match the new opening pointer and
	// swallow its pointerup, so the menu stayed in its "opening" (dismiss-on-touch) state.
	if (GALLERY_SEARCH_GESTURE) {
		clearTimeout(GALLERY_SEARCH_GESTURE.timer);
		GALLERY_SEARCH_GESTURE = null;
	}
	const result = resultFile?.closest('.result');
	const imageDetails = imageDetailsOverride?.querySelector('.infoDiv')
		|| imageDetailsOverride
		|| result?.querySelector('.infoDiv');
	if (!imageDetails) return;
	const imagePath = imagePathOverride || decodeURIComponent(resultFile.dataset.src);
	const imageId = imageIdOverride || resultFile.id.replace('image', '');

	const overlay = document.createElement('div');
	overlay.className = `galleryContextMenuOverlay${openingPointer ? ' opening' : ''}`;
	const menu = document.createElement('div');
	menu.className = 'galleryContextMenu';
	menu.setAttribute('role', 'dialog');
	menu.setAttribute('aria-label', 'Image actions');
	menu.tabIndex = -1;
	const header = imageDetails.cloneNode(true);
	header.classList.add('galleryContextHeader');
	menu.appendChild(header);

	const actions = document.createElement('div');
	actions.className = 'galleryContextActions';
	let selectButton = null;
	if (!hideSelectImage) {
		selectButton = document.createElement('button');
		selectButton.type = 'button';
		selectButton.textContent = 'Select image';
		selectButton.disabled = !resultFile;
		selectButton.addEventListener('click', () => {
			if (resultFile) selectImage(resultFile);
			closeGalleryContextMenu();
		});
	}
	const downloadButton = document.createElement('button');
	downloadButton.type = 'button';
	downloadButton.textContent = 'Download image';
	downloadButton.addEventListener('click', () => {
		downloadGalleryImage(imagePath);
		closeGalleryContextMenu();
	});
	const deleteButton = document.createElement('button');
	deleteButton.type = 'button';
	deleteButton.className = 'galleryDeleteButton';
	deleteButton.textContent = 'Delete image';
	deleteButton.addEventListener('click', () => {
		deleteFile(imagePath, imageId);
		closeGalleryContextMenu();
	});
	const closeButton = document.createElement('button');
	closeButton.type = 'button';
	closeButton.textContent = 'Close';
	closeButton.addEventListener('click', closeGalleryContextMenu);
	if (selectButton) actions.append(selectButton);
	actions.append(downloadButton, deleteButton, closeButton);
	menu.appendChild(actions);
	overlay.appendChild(menu);
	overlay.addEventListener('click', event => {
		if (event.target !== overlay) return;
		event.preventDefault();
		event.stopPropagation();
		closeGalleryContextMenu();
	});
	overlay.addEventListener('keydown', event => {
		if (event.key === 'Escape') {
			event.stopPropagation();
			closeGalleryContextMenu();
		}
	});
	['pointerdown', 'pointerup', 'pointercancel'].forEach(type => {
		overlay.addEventListener(type, event => event.stopPropagation());
	});
	const menuHost = document.fullscreenElement === MODAL ? MODAL : document.body;
	menuHost.appendChild(overlay);
	menu.focus();
	let openingPointerReleased = false;
	let enableMenuTimer;
	let dismissingPointerId = null;
	const enableMenu = () => {
		clearTimeout(enableMenuTimer);
		window.removeEventListener('pointerup', handleOpeningPointerEnd, true);
		window.removeEventListener('pointercancel', handleOpeningPointerEnd, true);
		document.removeEventListener('click', suppressOpeningClick, true);
		overlay.classList.remove('opening');
	};
	const handleOutsidePointerDown = event => {
		if (menu.contains(event.target) && !overlay.classList.contains('opening')) return;
		// FIX: while the menu is still "opening" (finger of the long press just lifted) a touch must never dismiss it.
		// If the opening state was left over, "touching the menu closes it immediately" was the result.
		if (overlay.classList.contains('opening')) {
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}
		event.preventDefault();
		event.stopImmediatePropagation();
		dismissingPointerId = event.pointerId;
		overlay.classList.add('dismissing');
	};
	const handleOutsidePointerEnd = event => {
		if (event.pointerId !== dismissingPointerId) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		closeGalleryContextMenu();
	};
	const handleOpeningPointerEnd = event => {
		if (!openingPointer || event.pointerId !== openingPointer.pointerId) return;
		window.removeEventListener('pointerup', handleOpeningPointerEnd, true);
		window.removeEventListener('pointercancel', handleOpeningPointerEnd, true);
		if (event.type === 'pointercancel') {
			enableMenu();
			return;
		}
		openingPointerReleased = true;
		// FIX: 500ms meant a prompt tap on a menu button was treated as "tap outside" and dismissed the menu
		clearTimeout(enableMenuTimer);
		enableMenuTimer = setTimeout(enableMenu, 300);
	};
	const suppressOpeningClick = event => {
		if (!openingPointer || !openingPointerReleased
			|| Math.hypot(event.clientX - openingPointer.clientX, event.clientY - openingPointer.clientY) > 30) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		enableMenu();
	};
	overlay._cleanup = () => {
		document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
		document.removeEventListener('pointerup', handleOutsidePointerEnd, true);
		document.removeEventListener('pointercancel', handleOutsidePointerEnd, true);
		window.removeEventListener('pointerup', handleOpeningPointerEnd, true);
		window.removeEventListener('pointercancel', handleOpeningPointerEnd, true);
		document.removeEventListener('click', suppressOpeningClick, true);
		clearTimeout(enableMenuTimer);
	};
	// FIX: safety net, the opening state always ends, even if the opening pointer's pointerup / click never arrives
	enableMenuTimer = setTimeout(enableMenu, 1500);
	document.addEventListener('pointerdown', handleOutsidePointerDown, true);
	document.addEventListener('pointerup', handleOutsidePointerEnd, true);
	document.addEventListener('pointercancel', handleOutsidePointerEnd, true);
	if (openingPointer) {
		window.addEventListener('pointerup', handleOpeningPointerEnd, true);
		window.addEventListener('pointercancel', handleOpeningPointerEnd, true);
		document.addEventListener('click', suppressOpeningClick, true);
	}

	const menuBounds = menu.getBoundingClientRect();
	const margin = 12;
	const viewport = getVisibleViewportSize();
	menu.style.left = `${Math.max(margin, viewport.width - menuBounds.width - margin)}px`;
	menu.style.top = `${Math.max(margin, viewport.height - menuBounds.height - margin)}px`;
}

function showCurrentModalContextMenu(openingPointer = null) {
	if (!CURRENT_IMAGE_PATH) return;
	const normalizePath = path => decodeURIComponent(path.replace(origin, ''))
		.replace(/^[/\\]+/, '').replace(/[/\\]+/g, '\\').toLowerCase();
	const currentPath = normalizePath(CURRENT_IMAGE_PATH);
	const resultFile = Array.from(RESULTS_CONTAINER.querySelectorAll('.resultFile'))
		.find(file => normalizePath(file.dataset.src) === currentPath) || null;
	const imageId = resultFile?.id.replace('image', '') || 'modal';
	showGalleryContextMenu(
		resultFile,
		openingPointer,
		document.querySelector('.modalImageDetails'),
		currentPath,
		imageId,
		true
	);
}

function getGallerySearchOptions(label) {
	const folderComponents = label.dataset.folderPath.split('/').filter(Boolean);
	// Ignore the extension and common numbered copy suffix when searching by filename.
	const filename = label.dataset.imageName.replace(/\.[^/.]+$/, '').replace(/(?:-\d+|\s+\(\d+\))$/, '');
	const components = [...folderComponents, filename];
	const options = [];
	let accumulatedPath = '';

	components.forEach(component => {
		// Treat each " - " segment as a search option while keeping its full path prefix.
		const separators = [...component.matchAll(/ - /g)].map(match => match.index);
		component.split(' - ').forEach((part, index) => {
			const componentPrefix = index < separators.length
				? component.slice(0, separators[index]).trim()
				: component.trim();
			const path = `${accumulatedPath}/${componentPrefix}`;
			const addTerm = term => {
				// Omit three-digit suffix markers and keep consecutive hashtag prefixes intact.
				term.split(/(?<!-)-\d{3}(?!\d)/).forEach(segment => {
					(segment.match(/[^#]+|#+[^#]*/g) || []).forEach(hashtagPart => {
						const normalizedTerm = hashtagPart.trim();
						if (!normalizedTerm) return;
						const tokens = normalizedTerm.split(/\s+/);
						if (!tokens.some(token => /^\d{4,}$/.test(token))) {
							options.push({ term: normalizedTerm, path });
							return;
						}

						// Make long standalone numbers searchable separately from surrounding text.
						let textTokens = [];
						const addTextTokens = () => {
							if (textTokens.length) options.push({ term: textTokens.join(' '), path });
							textTokens = [];
						};
						tokens.forEach(token => {
							if (/^\d{4,}$/.test(token)) {
								addTextTokens();
								options.push({ term: token, path });
							} else {
								textTokens.push(token);
							}
						});
						addTextTokens();
					});
				});
			};
			// Search parenthetical and square-bracketed labels separately, except short numeric suffixes.
			const bracketedText = /\(([^()]*)\)|\[([^[\]]*)\]/g;
			let previousEnd = 0;
			let match;

			while ((match = bracketedText.exec(part))) {
				const bracketTerm = (match[1] ?? match[2]).trim();
				if (/^\d{1,3}$/.test(bracketTerm)) continue;
				addTerm(part.slice(previousEnd, match.index));
				addTerm(bracketTerm);
				previousEnd = bracketedText.lastIndex;
			}
			addTerm(part.slice(previousEnd));
		});
		accumulatedPath += `/${component}`;
	});

	return options;
}

function openGallerySearchOptions(label) {
	const details = label.closest('.infoDiv');
	const optionsPanel = details.querySelector('.gallerySearchOptions');
	const contextHeader = label.closest('.galleryContextHeader');
	hideGallerySearchActions();
	document.querySelectorAll('.gallerySearchOptions.visible').forEach(panel => {
		if (panel === optionsPanel) return;
		panel.classList.remove('visible');
		panel.setAttribute('aria-hidden', 'true');
	});
	optionsPanel.replaceChildren();
	getGallerySearchOptions(label).forEach(option => {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'gallerySearchOption';
		button.textContent = option.term;
		button.dataset.searchTerm = option.term;
		button.dataset.searchPath = option.path;
		button.title = `Search for ${option.term}; hover or hold for add, remove, and path options; right-click to search ${option.path}; middle-click to exclude this term`;
		optionsPanel.appendChild(button);
	});
	if (contextHeader) {
		optionsPanel.classList.add('galleryContextSearchOptions');
		optionsPanel.style.left = '0px';
		optionsPanel.style.top = '0px';
		optionsPanel.style.bottom = 'auto';
	}
	optionsPanel.classList.add('visible');
	optionsPanel.setAttribute('aria-hidden', 'false');
	if (contextHeader) {
		const headerBounds = contextHeader.getBoundingClientRect();
		const panelBounds = optionsPanel.getBoundingClientRect();
		const margin = 8;
		const viewport = getVisibleViewportSize();
		const left = Math.max(margin, Math.min(headerBounds.left, viewport.width - panelBounds.width - margin));
		const belowTop = headerBounds.bottom + margin;
		const top = belowTop + panelBounds.height <= viewport.height - margin
			? belowTop
			: Math.max(margin, headerBounds.top - panelBounds.height - margin);
		optionsPanel.style.left = `${left}px`;
		optionsPanel.style.top = `${top}px`;
	}
}

function toggleGallerySearchOptions(label) {
	const optionsPanel = label.closest('.infoDiv').querySelector('.gallerySearchOptions');
	if (optionsPanel.classList.contains('visible')) {
		optionsPanel.classList.remove('visible');
		optionsPanel.setAttribute('aria-hidden', 'true');
		return;
	}
	openGallerySearchOptions(label);
}

function isMouseHoverAvailable() {
	return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function searchGalleryTerm(term) {
	// replace all '/' in term with '\'
	term = (term.startsWith('/') ? '\\images' : '') + term.replace(/\//g, '\\');
	window.open(`/search?view=tiles&searchText=${encodeURIComponent(term)}&sortBy=shuffle`, '_blank');
}

function searchGalleryTermInCurrentSearch(term, operator) {
	const url = new URL(window.location.href);
	const currentSearchText = url.searchParams.get('searchText') || '';
	url.searchParams.set('searchText', currentSearchText
		? `${currentSearchText} ${operator}${term}`
		: term);
	window.open(url.href, '_blank', 'noopener');
}

function hideGallerySearchActions() {
	clearTimeout(GALLERY_SEARCH_ACTION_HIDE_TIMER);
	GALLERY_SEARCH_ACTION_HIDE_TIMER = null;
	clearTimeout(GALLERY_SEARCH_ACTION_SHOW_TIMER);
	GALLERY_SEARCH_ACTION_SHOW_TIMER = null;
	GALLERY_SEARCH_ACTION_PENDING_OPTION = null;
	GALLERY_SEARCH_ACTION_POPUP?.remove();
	GALLERY_SEARCH_ACTION_POPUP = null;
	GALLERY_SEARCH_ACTION_OPTION = null;
}

function scheduleHideGallerySearchActions() {
	clearTimeout(GALLERY_SEARCH_ACTION_HIDE_TIMER);
	GALLERY_SEARCH_ACTION_HIDE_TIMER = setTimeout(hideGallerySearchActions, 250);
}

function showGallerySearchActions(option) {
	hideGallerySearchActions();
	const popup = document.createElement('div');
	popup.className = 'gallerySearchActions';
	popup.setAttribute('role', 'group');
	popup.setAttribute('aria-label', `Search options for ${option.dataset.searchTerm}`);
	[
		{ action: 'add', label: 'Add' },
		{ action: 'remove', label: 'Remove' },
		{ action: 'path', label: 'Path' }
	].forEach(({ action, label }) => {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'gallerySearchAction';
		button.dataset.searchAction = action;
		button.textContent = label;
		popup.appendChild(button);
	});
	document.body.appendChild(popup);
	GALLERY_SEARCH_ACTION_OPTION = option;
	GALLERY_SEARCH_ACTION_POPUP = popup;

	const bounds = option.getBoundingClientRect();
	const popupBounds = popup.getBoundingClientRect();
	const margin = 8;
	const left = Math.max(margin, Math.min(
		bounds.left + (bounds.width - popupBounds.width) / 2,
		window.innerWidth - popupBounds.width - margin
	));
	const top = Math.max(margin, bounds.top - popupBounds.height);
	popup.style.left = `${left}px`;
	popup.style.top = `${top}px`;
}

function copyTextWithExecCommand(text) {
	const textarea = document.createElement('textarea');
	textarea.value = text;
	textarea.setAttribute('readonly', '');
	textarea.style.position = 'fixed';
	textarea.style.left = '-9999px';
	document.body.appendChild(textarea);

	try {
		textarea.focus();
		textarea.select();
		textarea.setSelectionRange(0, textarea.value.length);
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		textarea.remove();
	}
}

function copyGalleryLabel(label) {
	const text = label.dataset.copyText || '';
	const showCopiedPopup = () => {
		const copiedType = label.dataset.gallerySearchLabel === 'filename' ? 'Filename' : 'Path';
		showPopup(`${copiedType} copied`, 'info', 3000);
	};
	const copyWithFallback = () => {
		if (copyTextWithExecCommand(text)) showCopiedPopup();
		else showPopup('Could not copy to clipboard', 'error');
	};

	if (!navigator.clipboard?.writeText) {
		copyWithFallback();
		return;
	}

	try {
		navigator.clipboard.writeText(text)
			.then(showCopiedPopup)
			.catch(copyWithFallback);
	} catch {
		copyWithFallback();
	}
}

function handleGallerySearchPointerDown(event) {
	const target = event.target instanceof Element ? event.target : null;
	const option = target?.closest('.gallerySearchOption');
	const label = target?.closest('.gallerySearchLabel');
	const contextHeader = target?.closest('.galleryContextHeader');
	if ((!option && !label && !contextHeader) || event.button !== 0) return;
	event.stopImmediatePropagation();
	// FIX: a second finger / quick re-press used to overwrite the gesture and leak the first long-press timer
	if (GALLERY_SEARCH_GESTURE) clearTimeout(GALLERY_SEARCH_GESTURE.timer);
	// a new press on this element means any pending "ignore the next click" belongs to an older gesture
	GALLERY_SUPPRESSED_CLICKS.delete(option || label || contextHeader);
	GALLERY_SEARCH_GESTURE = {
		element: option || label || contextHeader,
		pointerId: event.pointerId,
		startX: event.clientX,
		startY: event.clientY,
		triggered: false,
		timer: setTimeout(() => {
			const gesture = GALLERY_SEARCH_GESTURE;
			if (!gesture || gesture.pointerId !== event.pointerId) return;
			gesture.triggered = true;
			if (option) showGallerySearchActions(option);
			else if (label) toggleGallerySearchOptions(label);
			else openGallerySearchOptions(contextHeader.querySelector('.gallerySearchLabel'));
		}, 400)
	};
}

function handleGallerySearchPointerMove(event) {
	const gesture = GALLERY_SEARCH_GESTURE;
	if (!gesture || event.pointerId !== gesture.pointerId) return;
	if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 12) {
		clearTimeout(gesture.timer);
		GALLERY_SEARCH_GESTURE = null;
	}
	event.stopImmediatePropagation();
}

function handleGallerySearchPointerEnd(event) {
	const gesture = GALLERY_SEARCH_GESTURE;
	if (!gesture || event.pointerId !== gesture.pointerId) return;
	clearTimeout(gesture.timer);
	const shouldCopy = event.type === 'pointerup'
		&& event.pointerType !== 'mouse'
		&& gesture.element.classList.contains('gallerySearchLabel')
		&& !gesture.triggered;
	if (gesture.triggered || shouldCopy) {
		// FIX: suppress by time window (consumed by the click handler or expiring), not by setTimeout(0)
		if (event.type === 'pointerup') {
			GALLERY_SUPPRESSED_CLICKS.set(gesture.element, performance.now() + GALLERY_CLICK_SUPPRESS_MS);
		}
		event.preventDefault();
	}
	if (shouldCopy) copyGalleryLabel(gesture.element);
	event.stopImmediatePropagation();
	GALLERY_SEARCH_GESTURE = null;
}

document.addEventListener('pointerdown', handleGallerySearchPointerDown, true);
document.addEventListener('pointermove', handleGallerySearchPointerMove, true);
document.addEventListener('pointerup', handleGallerySearchPointerEnd, true);
document.addEventListener('pointercancel', handleGallerySearchPointerEnd, true);
document.addEventListener('click', event => {
	const target = event.target instanceof Element ? event.target : null;
	const option = target?.closest('.gallerySearchOption');
	const label = target?.closest('.gallerySearchLabel');
	const contextHeader = target?.closest('.galleryContextHeader');
	if (!option && !label && !contextHeader) return;
	const suppressedUntil = GALLERY_SUPPRESSED_CLICKS.get(option || label || contextHeader);
	if (suppressedUntil !== undefined) {
		GALLERY_SUPPRESSED_CLICKS.delete(option || label || contextHeader);
		if (performance.now() < suppressedUntil) {
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}
	}
	event.preventDefault();
	event.stopImmediatePropagation();
	if (option) searchGalleryTerm(option.dataset.searchTerm);
	else if (label) copyGalleryLabel(label);
}, true);
document.addEventListener('click', event => {
	const target = event.target instanceof Element ? event.target : null;
	const actionButton = target?.closest('.gallerySearchAction');
	if (!actionButton || !GALLERY_SEARCH_ACTION_OPTION) return;
	event.preventDefault();
	event.stopImmediatePropagation();
	const option = GALLERY_SEARCH_ACTION_OPTION;
	const term = option.dataset.searchTerm;
	switch (actionButton.dataset.searchAction) {
		case 'add':
			searchGalleryTermInCurrentSearch(term, '&&');
			break;
		case 'remove':
			searchGalleryTermInCurrentSearch(term, '!!');
			break;
		case 'path':
			searchGalleryTerm(option.dataset.searchPath);
			break;
	}
	hideGallerySearchActions();
}, true);
document.addEventListener('auxclick', event => {
	if (event.button !== 1) return;
	const target = event.target instanceof Element ? event.target : null;
	const option = target?.closest('.gallerySearchOption');
	if (!option) return;
	event.preventDefault();
	event.stopImmediatePropagation();
	searchGalleryTermInCurrentSearch(option.dataset.searchTerm, '!!');
}, true);
document.addEventListener('contextmenu', event => {
	const target = event.target instanceof Element ? event.target : null;
	const option = target?.closest('.gallerySearchOption');
	const label = target?.closest('.gallerySearchLabel');
	if (!option && !label) return;
	event.preventDefault();
	event.stopImmediatePropagation();
	const gesture = GALLERY_SEARCH_GESTURE;
	if (gesture && gesture.element === (option || label)) {
		if (gesture.triggered) return;
		clearTimeout(gesture.timer);
		gesture.triggered = true;
	}
	if (option) searchGalleryTerm(option.dataset.searchPath);
	else toggleGallerySearchOptions(label);
}, true);
document.addEventListener('mouseover', event => {
	if (!isMouseHoverAvailable()) return;
	const target = event.target instanceof Element ? event.target : null;
	if (target?.closest('.gallerySearchActions')) {
		clearTimeout(GALLERY_SEARCH_ACTION_HIDE_TIMER);
		GALLERY_SEARCH_ACTION_HIDE_TIMER = null;
		return;
	}
	const option = target?.closest('.gallerySearchOption');
	if (option && !option.contains(event.relatedTarget)) {
		if (GALLERY_SEARCH_ACTION_OPTION !== option) {
			hideGallerySearchActions();
			GALLERY_SEARCH_ACTION_PENDING_OPTION = option;
			GALLERY_SEARCH_ACTION_SHOW_TIMER = setTimeout(() => {
				if (GALLERY_SEARCH_ACTION_PENDING_OPTION !== option) return;
				GALLERY_SEARCH_ACTION_SHOW_TIMER = null;
				GALLERY_SEARCH_ACTION_PENDING_OPTION = null;
				showGallerySearchActions(option);
			}, 300);
		}
		return;
	}
	const label = target?.closest('.gallerySearchLabel');
	if (!label || label.contains(event.relatedTarget)) return;
	openGallerySearchOptions(label);
}, true);
document.addEventListener('mouseout', event => {
	if (!isMouseHoverAvailable()) return;
	const target = event.target instanceof Element ? event.target : null;
	const actionPopup = target?.closest('.gallerySearchActions');
	if (actionPopup) {
		if (!actionPopup.contains(event.relatedTarget)
			&& !GALLERY_SEARCH_ACTION_OPTION?.contains(event.relatedTarget)) {
			scheduleHideGallerySearchActions();
		}
		return;
	}
	const option = target?.closest('.gallerySearchOption');
	if (option && !option.contains(event.relatedTarget)) {
		if (GALLERY_SEARCH_ACTION_PENDING_OPTION === option) {
			clearTimeout(GALLERY_SEARCH_ACTION_SHOW_TIMER);
			GALLERY_SEARCH_ACTION_SHOW_TIMER = null;
			GALLERY_SEARCH_ACTION_PENDING_OPTION = null;
		}
		if (!GALLERY_SEARCH_ACTION_POPUP?.contains(event.relatedTarget)
			&& GALLERY_SEARCH_ACTION_OPTION === option) {
			scheduleHideGallerySearchActions();
		}
		return;
	}
	const details = target?.closest('.infoDiv');
	if (!details || details.contains(event.relatedTarget)) return;
	const optionsPanel = details.querySelector('.gallerySearchOptions');
	optionsPanel.classList.remove('visible');
	optionsPanel.setAttribute('aria-hidden', 'true');
}, true);

function resultsContainerSwipeHandler(swipeDirection, event) {
	// pointer moved to right
	if (swipeDirection === 'right') {
		// showPopup('pointer moved to right 👉');
		// console.log('pointer moved to right 👉');
		if (document.getElementById('sidebar').classList.contains('open')) {
			closeSidebar();
		} else if (event.target && event.target.classList.contains('videoFile')) {
			event.target.requestFullscreen();
		} else {
			resetSelectionState();
		}
		// pointer moved to left
	} else if (swipeDirection === 'left') {
		// showPopup('pointer moved to left 👈');
		// console.log('pointer moved to left 👈');
		openSidebar();
	}
}

function modalSwipeHandler(pointerMovedTo, navigateFromPanEdge = false) {
	if (IS_VIEWER_ZOOMED && !navigateFromPanEdge) return;
	// pointer moved to right
	if ((pointerMovedTo === 'down' || pointerMovedTo === 'up')) {
		closeModal();
	} else if (pointerMovedTo === 'right') {
		if (GLOBAL_TRAVERSAL_MODE) showPreviousImage();
		else showPreviousImageFromSearch();
	} else if (pointerMovedTo === 'left') {
		if (GLOBAL_TRAVERSAL_MODE) showNextImage();
		else showNextImageFromSearch();
	}
}

function scrollToCurrentImage(resultId) {

	if (resultId) {
		document.getElementById(resultId).scrollIntoView({
			// behavior: "smooth",
			block: "nearest",
			inline: "nearest"
		});
	} else {
		const currentImage = document.getElementById(`image${CURRENT_IMAGE_ID_NUM}`);
		if (currentImage) {
			currentImage.scrollIntoView({
				// behavior: "smooth",
				block: "nearest",
				inline: "nearest"
			});
		}
	}

}

function getRandom(arr) {
	const randomIndex = Math.floor(Math.random() * arr.length);
	return arr[randomIndex];
}

document.addEventListener("DOMContentLoaded", function () {
	setupCustomSuggestions();
	RESULTS_CONTAINER = document.querySelector('.results');
	SIDEBAR = document.getElementById('sidebar');
	SIDEBAR_TOGGLE_BUTTON = document.getElementById('sidebarToggleButton');
	const closeSidebarOnOutsideInteraction = event => {
		if (SIDEBAR_PINNED || !SIDEBAR.classList.contains('open')) return;
		if (SIDEBAR.contains(event.target) || SIDEBAR_TOGGLE_BUTTON.contains(event.target)) return;
		closeSidebar();
	};
	document.addEventListener('pointerdown', closeSidebarOnOutsideInteraction);
	document.addEventListener('focusin', closeSidebarOnOutsideInteraction);
	MODAL = document.getElementById("modal");
	MODAL_IMAGE_CONTAINER = document.querySelector('.modalImageContainer');
	MODAL_IMAGE_CONTAINER.addEventListener('dragstart', event => event.preventDefault());
	MODAL_IMAGE = document.createElement('img');
	MODAL_IMAGE.className = 'modalViewerImage';
	MODAL_IMAGE.draggable = false;
	MODAL_IMAGE_CONTAINER.appendChild(MODAL_IMAGE);
	window.addEventListener('resize', () => {
		if (!MODAL_IMAGE.naturalWidth) return;
		if (MODAL_ZOOM_MODE === 'fit' || MODAL_ZOOM_MODE === 'fill' || MODAL_ZOOM_MODE === 'actual') {
			setModalZoomMode(MODAL_ZOOM_MODE);
		} else {
			renderModalImage();
		}
	});
	MODAL_VIDEO_CONTAINER = document.querySelector('.modalVideoContainer');
	MODAL_VIDEO = document.querySelector('.modalVideo');
	MODAL_CLOSE_BUTTON = document.getElementById('modalCloseButton');
	MODAL_NEXT_BUTTON = document.getElementById('modalNextButton');
	MODAL_PREV_BUTTON = document.getElementById('modalPreviousButton');
	MODAL_NEXT_FROM_SEARCH_BUTTON = document.getElementById('modalNextFromResultsButton');
	MODAL_PREV_FROM_SEARCH_BUTTON = document.getElementById('modalPreviousFromResultsButton');
	// read the operation history from local storage and update the history buttons for repective operations forms
	updateHistoryButtons(null);

	if (SIDEBAR_PINNED) {
		const mainDiv = document.querySelector('.mainDiv');
		mainDiv.classList.add('pinned');
		toggleSidebar();
		const pinSidebarCheckbox = document.getElementById('pinSidebarCheckbox');
		pinSidebarCheckbox.checked = true;
	}

	// render directory tree:
	refreshDirectoryTree();

	// convertin URL query params to
	QUERY_STRING = window.location.search;
	const searchParams = new URLSearchParams(QUERY_STRING);
	for (const [key, value] of searchParams) {
		QUERY_PARAMS[key] = value;
	}
	// console.log(queryString, queryParams);

	// setting form fields on load
	const view = document.getElementById('view');
	const searchText = document.getElementById('searchText');
	view.value = QUERY_PARAMS.view || 'tiles';
	searchText.value = QUERY_PARAMS.searchText;

	HEADER = document.querySelector('.header');
	HEADER_HEIGHT = HEADER.offsetHeight;

	// view specific stuff
	if (view.value !== 'tiles') {
		dragToScrollEnable();
	} else {
		// load slider values from storage
		const slider = document.getElementById('slider')
		if (sessionStorage.sliderValue) {
			slider.value = sessionStorage.sliderValue;
		} else if (localStorage.sliderValue) {
			slider.value = localStorage.sliderValue;
		}

		// Setting image size as per stored slider value 'on load' i.e. 1
		changeTileSize();

		// add lazy load listener
		window.addEventListener('scroll', loadMore);
	}

	if (sessionStorage.globalTraversalMode != null) {
		GLOBAL_TRAVERSAL_MODE = JSON.parse(sessionStorage.globalTraversalMode);
	} else if (localStorage.globalTraversalMode != null) {
		GLOBAL_TRAVERSAL_MODE = JSON.parse(localStorage.globalTraversalMode);
	} else {
		GLOBAL_TRAVERSAL_MODE = true;
	}
	document.getElementById('globalTraversalModeCheckbox').checked = GLOBAL_TRAVERSAL_MODE;

	if (sessionStorage.animationsEnabled != null) {
		ANIMATIONS_ENABLED = JSON.parse(sessionStorage.animationsEnabled);
	} else if (localStorage.animationsEnabled != null) {
		ANIMATIONS_ENABLED = JSON.parse(localStorage.animationsEnabled);
	} else {
		ANIMATIONS_ENABLED = true;
	}
	document.getElementById('animationsCheckbox').checked = ANIMATIONS_ENABLED;

	let galleryDetailsEnabled = true;
	if (sessionStorage.galleryDetailsEnabled != null) {
		galleryDetailsEnabled = JSON.parse(sessionStorage.galleryDetailsEnabled);
	} else if (localStorage.galleryDetailsEnabled != null) {
		galleryDetailsEnabled = JSON.parse(localStorage.galleryDetailsEnabled);
	}
	const galleryDetailsCheckbox = document.getElementById('galleryDetailsCheckbox');
	galleryDetailsCheckbox.checked = galleryDetailsEnabled;
	document.body.classList.toggle('galleryDetailsOnTap', !galleryDetailsEnabled);

	if (sessionStorage.modalFullscreenEnabled != null) {
		MODAL_FULLSCREEN_ENABLED = JSON.parse(sessionStorage.modalFullscreenEnabled);
	} else if (localStorage.modalFullscreenEnabled != null) {
		MODAL_FULLSCREEN_ENABLED = JSON.parse(localStorage.modalFullscreenEnabled);
	}
	document.getElementById('modalFullscreenCheckbox').checked = MODAL_FULLSCREEN_ENABLED;

	let transparencyEnabled = true;
	const storedTransparencyEnabled = sessionStorage.transparencyEnabled
		?? localStorage.transparencyEnabled
		?? sessionStorage.backdropBlurEnabled
		?? sessionStorage.modalBlurEnabled
		?? localStorage.backdropBlurEnabled
		?? localStorage.modalBlurEnabled;
	if (storedTransparencyEnabled != null) {
		transparencyEnabled = JSON.parse(storedTransparencyEnabled);
	}
	const transparencyCheckbox = document.getElementById('transparencyCheckbox');
	transparencyCheckbox.checked = transparencyEnabled;
	document.documentElement.classList.toggle('noTransparency', !transparencyEnabled);

	// MODAL SINGLE IMAGE VIEWER

	MODAL_CLOSE_BUTTON.onclick = function () {
		if (!areModalButtonsEnabled()) return;
		closeModal();
	}

	MODAL_NEXT_BUTTON.onclick = function () {
		if (!areModalButtonsEnabled()) return;
		console.log('modal next button pressed');
		showNextImage();
	}

	MODAL_PREV_BUTTON.onclick = function () {
		if (!areModalButtonsEnabled()) return;
		console.log('modal next button pressed');
		showPreviousImage();
	}

	MODAL_NEXT_FROM_SEARCH_BUTTON.onclick = function () {
		if (!areModalButtonsEnabled()) return;
		showNextImageFromSearch();
	}

	MODAL_PREV_FROM_SEARCH_BUTTON.onclick = function () {
		if (!areModalButtonsEnabled()) return;
		showPreviousImageFromSearch();
	}

	// add click listeners if not in coarse pointer mode(ie using mouse)
	// if (!COARSE_POINTER_MEDIA_QUERY.matches) {
	// Attach a click event listener to the parent element
	RESULTS_CONTAINER.addEventListener('click', function (event) {
		// console.log('clicked');
		if (LAST_SELECTED_IMAGE_INDEX > -1 &&
			event.target.classList.contains('resultFile') && event.shiftKey) {
			handleRangeSelection(event.target);
		} else if (event.target.classList.contains('resultFile') && event.ctrlKey) {
			// select unselect with ctrl key OR single left click (if selection mode is on)
			if (event.target.classList.contains('selectedImage')) {
				deselectImage(event.target);
			} else {
				selectImage(event.target);
			}
			// console.log(selectedImages);

		} else if (event.target.tagName == 'VIDEO') {
			// videos are handled by mousedown and mouseup events this fucks up with those
			event.preventDefault();
		}
		// if (event.target.classList.contains('resultFile')) {
		// 	// to record last interacted image, used to scroll to correct position on zoom change
		// 	LAST_VIEWED_IMAGE_ID = event.target.id;
		// }
		// udpateSelectedFilesCount();
	});

	// }

	// prevent the page form reloading when these forms are submitted
	const moveForm = document.getElementById('moveForm');
	moveForm.onsubmit = (event) => { event.preventDefault(); }
	const renameBulkForm = document.getElementById('renameBulkForm');
	renameBulkForm.onsubmit = (event) => { event.preventDefault(); }
	const appendToNameForm = document.getElementById('appendToNameForm');
	appendToNameForm.onsubmit = (event) => { event.preventDefault(); }
	const prependToNameForm = document.getElementById('prependToNameForm');
	prependToNameForm.onsubmit = (event) => { event.preventDefault(); }
	const removeFromNameForm = document.getElementById('removeFromNameForm');
	removeFromNameForm.onsubmit = (event) => { event.preventDefault(); }
	const replaceInNameForm = document.getElementById('replaceInNameForm');
	replaceInNameForm.onsubmit = (event) => { event.preventDefault(); }

	// Touch listeners for touch devices
	// if (COARSE_POINTER_MEDIA_QUERY.matches) {

	// 	// HAMMERTIME!!

	// disable context menu on touch devices for results container
	RESULTS_CONTAINER.addEventListener('contextmenu', function (event) {
		if (COARSE_POINTER_MEDIA_QUERY.matches && event.target.classList.contains('resultFile'))
			event.preventDefault();
		// resultsContainerLongPressHandler(event);
	});

	let RESULTS_START_X = 0;
	let RESULTS_START_Y = 0;
	let RESULTS_ACTIVE_POINTER_ID = null;
	let RESULTS_ACTIVE_TARGET = null;
	let RESULTS_LONG_PRESS_ACTIVATED = false;
	let RESULTS_SWIPE_TRIGGERED = false;
	let RESULTS_CHECKBOX_POINTER_ID = null;
	let RESULTS_CHECKBOX_POINTER = null;
	const RESULTS_CHECKBOX_CLICKS_TO_SUPPRESS = new WeakMap();

	function getCheckboxAtPointer(event) {
		const target = event.target instanceof Element ? event.target : null;
		const directCheckbox = target?.closest('.selectCheckbox');
		if (directCheckbox) return directCheckbox;

		const checkbox = target?.closest('.result')?.querySelector('.selectCheckbox');
		if (!checkbox || getComputedStyle(checkbox).display === 'none') return null;
		const bounds = checkbox.getBoundingClientRect();
		return event.clientX >= bounds.left && event.clientX <= bounds.right
			&& event.clientY >= bounds.top && event.clientY <= bounds.bottom
			? checkbox
			: null;
	}

	RESULTS_CONTAINER.addEventListener('click', function (event) {
		const target = event.target instanceof Element ? event.target : null;
		const checkbox = target?.closest('.selectCheckbox');
		if (!checkbox) return;

		// FIX: the entry now holds a timestamp. Previously it was matched by pointerId, and if the browser's click
		// reported a different/absent pointerId the native click was NOT suppressed: the checkbox toggled twice
		// (our manual toggle + the native one) and the tap looked like it did nothing.
		const suppressUntil = RESULTS_CHECKBOX_CLICKS_TO_SUPPRESS.get(checkbox);
		if (suppressUntil == null) return;
		RESULTS_CHECKBOX_CLICKS_TO_SUPPRESS.delete(checkbox);
		if (performance.now() > suppressUntil) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}, true);

	RESULTS_CONTAINER.addEventListener('pointerdown', function (event) {
		if (event.shiftKey || event.ctrlKey) return;
		const checkbox = getCheckboxAtPointer(event);
		if (checkbox) {
			RESULTS_CHECKBOX_CLICKS_TO_SUPPRESS.delete(checkbox);
			if (event.pointerType !== 'mouse' && event.button === 0) {
				event.preventDefault();
				RESULTS_CHECKBOX_POINTER_ID = event.pointerId;
				RESULTS_CHECKBOX_POINTER = checkbox;
			}
			return;
		}

		event.preventDefault();
		// showPopup('pointerdown');
		// console.log(`🔽 pointer down, LONG_PRESS_TIMEOUT: ${LONG_PRESS_TIMEOUT}, LONG_PRESS_ACTIVATED: ${RESULTS_LONG_PRESS_ACTIVATED}`);
		// Ignore secondary buttons (right click, etc.)
		if (event.button !== 0) {
			// console.log('secondary button, ignored');
			return;
		};

		const target = event.target;
		// console.log(target.classList);

		// FIX: start every gesture from a clean state. A previous gesture that ended in pointercancel (e.g. the browser
		// took over for scrolling) left RESULTS_SWIPE_TRIGGERED / RESULTS_LONG_PRESS_ACTIVATED stuck at true, so the
		// NEXT tap was ignored. A previous timer that was never cleared (2nd finger, early returns) also fired later
		// and selected / opened a menu for no visible reason.
		if (LONG_PRESS_TIMEOUT) {
			clearTimeout(LONG_PRESS_TIMEOUT);
			LONG_PRESS_TIMEOUT = null;
		}
		RESULTS_LONG_PRESS_ACTIVATED = false;
		RESULTS_SWIPE_TRIGGERED = false;

		RESULTS_ACTIVE_POINTER_ID = event.pointerId;
		RESULTS_ACTIVE_TARGET = target;
		RESULTS_START_X = event.clientX;
		RESULTS_START_Y = event.clientY;
		const longPressDelay = event.pointerType === 'mouse' ? LONG_PRESS_DELAY : LONG_PRESS_DELAY_TOUCH;

		// speed up video
		if (target && (target.classList.contains('videoFile')) && !target.paused
			&& !(event.pointerType !== 'mouse'
				&& document.body.classList.contains('galleryDetailsOnTap')
				&& !SELECTION_MODE)) {
			// console.log('video not paused, setting video speedup timeout');
			LONG_PRESS_TIMEOUT = setTimeout(function () {
				// console.log(`video sped up ⏩`);
				target.playbackRate = SPEEDUP_RATE;
				LONG_PRESS_TIMEOUT = null;
				RESULTS_LONG_PRESS_ACTIVATED = true;
			}, longPressDelay);
			return;
		}
		// select/deselect file
		if (target && (target.classList.contains('resultFile'))) {
			LONG_PRESS_TIMEOUT = setTimeout(function () {
				if (event.pointerType !== 'mouse'
					&& document.body.classList.contains('galleryDetailsOnTap')
					&& !SELECTION_MODE) {
					showGalleryContextMenu(target, event);
				} else {
					resultsContainerLongPressHandler(event);
				}
				LONG_PRESS_TIMEOUT = null;
				RESULTS_LONG_PRESS_ACTIVATED = true;
				// the click the browser sends after releasing this long press must not open / toggle anything
				suppressGhostClicksAfterRelease();
			}, longPressDelay);
			// console.log('LONG_PRESS_TIMEOUT');
			// console.log(LONG_PRESS_TIMEOUT);

			return;
		}
		// console.log(`🚫 pointer down, LONG_PRESS_TIMEOUT: ${LONG_PRESS_TIMEOUT}, LONG_PRESS_ACTIVATED: ${RESULTS_LONG_PRESS_ACTIVATED}`);
	});

	RESULTS_CONTAINER.addEventListener('pointermove', function (event) {
		if (event.shiftKey || event.ctrlKey) return;

		// console.log('pointer move');
		if (event.pointerId !== RESULTS_ACTIVE_POINTER_ID) {
			// console.log('pointer changed, ignored');
			return
		};

		if (RESULTS_SWIPE_TRIGGERED) {
			// console.log('swipe triggered, ignored');
			return
		};

		// FIX: the finger moved, so this is not a long press any more. The timer used to keep running during
		// swipes / slow scroll starts and then selected an image or opened the context menu in the middle of them
		// (two actions from one touch).
		if (LONG_PRESS_TIMEOUT && Math.hypot(event.clientX - RESULTS_START_X, event.clientY - RESULTS_START_Y) > LONG_PRESS_MOVE_TOLERANCE) {
			clearTimeout(LONG_PRESS_TIMEOUT);
			LONG_PRESS_TIMEOUT = null;
		}

		// a long press already did its job (select / menu / video speed-up): don't also treat the release drag as a swipe
		if (RESULTS_LONG_PRESS_ACTIVATED) return;

		const deltaX = event.clientX - RESULTS_START_X;
		if (Math.abs(deltaX) > SWIPE_THRESHOLD) {
			// showPopup(`🔺deltaX: ${deltaX}`);
			RESULTS_SWIPE_TRIGGERED = true;
			resultsContainerSwipeHandler(deltaX > 0 ? 'right' : 'left', event);
		}

		const deltaY = event.clientY - RESULTS_START_Y;
		if (deltaY < -5) {
			// Scrolling down - hide header
			HEADER.classList.remove('pinned');
			HEADER.classList.add('unpinned');
		} else if (deltaY > 5) {
			// Scrolling up - show header
			HEADER.classList.remove('unpinned');
			HEADER.classList.add('pinned');
		}

	});

	// results container events

	RESULTS_CONTAINER.addEventListener('pointerup', function (event) {
		if (event.shiftKey || event.ctrlKey) return;
		const checkbox = getCheckboxAtPointer(event);
		if (RESULTS_CHECKBOX_POINTER_ID === event.pointerId) {
			event.preventDefault();
			if (checkbox === RESULTS_CHECKBOX_POINTER) {
				// timestamp window: the native click that follows this touch must not toggle the checkbox a second time
				RESULTS_CHECKBOX_CLICKS_TO_SUPPRESS.set(checkbox, performance.now() + 800);
				checkbox.checked = !checkbox.checked;
				handleSelectionCheckboxInput(checkbox);
			}
			RESULTS_CHECKBOX_POINTER_ID = null;
			RESULTS_CHECKBOX_POINTER = null;
			return;
		}
		if (checkbox) return;

		event.preventDefault();
		// showPopup('pointerup');
		// console.log(`🔼 pointer up, LONG_PRESS_TIMEOUT: ${LONG_PRESS_TIMEOUT}, LONG_PRESS_ACTIVATED: ${RESULTS_LONG_PRESS_ACTIVATED}, targetType: ${event.target.nodeName}`);
		if (event.pointerId !== RESULTS_ACTIVE_POINTER_ID) {
			// console.log('pointer changed, ignored');
			return
		};

		const target = event.target;

		// FIX: snapshot and reset ALL gesture state up front, so no code path below (or an exception) can leave
		// a flag or timer behind for the next tap.
		const longPressActivated = RESULTS_LONG_PRESS_ACTIVATED;
		const swipeTriggered = RESULTS_SWIPE_TRIGGERED;
		RESULTS_ACTIVE_POINTER_ID = null;
		RESULTS_ACTIVE_TARGET = null;
		RESULTS_LONG_PRESS_ACTIVATED = false;
		RESULTS_SWIPE_TRIGGERED = false;
		if (LONG_PRESS_TIMEOUT) {
			clearTimeout(LONG_PRESS_TIMEOUT);
			LONG_PRESS_TIMEOUT = null;
		}

		// pointer up on video
		if (!swipeTriggered && target && (target.classList.contains('videoFile')) && (!longPressActivated || !target.paused)) {
			event.preventDefault();
			// console.log('pointer up on video file');
			if (target.paused) {
				// console.log(`video is paused hence playing ▶`);
				target.play()
			} else if (target.playbackRate == 1) {
				// console.log(`video is playing at 1x hence pausing ⏸`);
				target.pause();
			}
			if (target.playbackRate != 1) {
				// console.log(`video is playing at ${target.playbackRate}x hence resetting to 1x`);
				target.playbackRate = 1;
			}
			LAST_VIEWED_IMAGE_ID = target.id;
		}

		// pointer up on image
		if (!swipeTriggered && target && (target.classList.contains('imageFile')) && !longPressActivated) {
			// console.log('pointer up on image file, opening image');
			MODAL_IS_OPENING = true;
			// FIX: the modal opens on pointerup, but touch browsers still send the tap's `click` afterwards, hit-tested
			// on whatever is now under the finger (modal buttons, search labels, ...). Swallow that click.
			suppressGhostClicks();
			showModal(target.src, true, target);
			// add a timer to prevent immediate closing of modal MODAL_IS_OPENING
			setTimeout(function () {
				MODAL_IS_OPENING = false;
			}, 100);
		}
	});

	RESULTS_CONTAINER.addEventListener('pointercancel', function (event) {
		// showPopup('❌ pointer cancel', null, 1000);
		// console.log('❌ pointer cancel');

		if (LONG_PRESS_TIMEOUT) {
			clearTimeout(LONG_PRESS_TIMEOUT);
			LONG_PRESS_TIMEOUT = null;
		}
		// FIX: pointercancel is what a touch scroll produces (touch-action: pan-y hands the gesture to the browser).
		// These flags used to survive it, which made the following tap do nothing ("first tap doesn't register").
		RESULTS_LONG_PRESS_ACTIVATED = false;
		RESULTS_SWIPE_TRIGGERED = false;
		// a video that was sped up by a long press would otherwise stay at 4x
		if (event.pointerId === RESULTS_ACTIVE_POINTER_ID && RESULTS_ACTIVE_TARGET?.classList?.contains('videoFile')
			&& RESULTS_ACTIVE_TARGET.playbackRate != 1) {
			RESULTS_ACTIVE_TARGET.playbackRate = 1;
		}
		RESULTS_ACTIVE_POINTER_ID = null;
		RESULTS_ACTIVE_TARGET = null;
		if (RESULTS_CHECKBOX_POINTER_ID === event.pointerId) {
			RESULTS_CHECKBOX_POINTER_ID = null;
			RESULTS_CHECKBOX_POINTER = null;
		}
	});


	// MODAL EVENTS

	MODAL.addEventListener('pointerdown', function (event) {
		if ((event.pointerType === 'mouse' && event.button !== 0)
			|| MODAL_VIDEO_CONTAINER.style.display === 'block') return;

		cancelModalPanInertia();

		// FIX: a second finger replaces the gesture; stop the old one's long-press timer so it can't fire later
		if (MODAL_GESTURE) clearTimeout(MODAL_GESTURE.longPressTimer);

		const now = Date.now();
		const modalButton = event.target.closest('.modalButton');
		const isDoubleTap = !modalButton && MODAL_LAST_TAP
			&& MODAL_LAST_TAP.pointerType === event.pointerType
			&& now - MODAL_LAST_TAP.time < (event.pointerType === 'mouse' ? DOUBLE_CLICK_TIMEOUT : DOUBLE_TAP_TIMEOUT)
			&& Math.hypot(event.clientX - MODAL_LAST_TAP.x, event.clientY - MODAL_LAST_TAP.y) < 50;
		if (isDoubleTap) clearTimeout(MODAL_TAP_TIMER);
		MODAL_GESTURE = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			startPanX: MODAL_IMAGE_PAN_X,
			startPanY: MODAL_IMAGE_PAN_Y,
			startScale: MODAL_IMAGE_SCALE,
			lastX: event.clientX,
			lastY: event.clientY,
			lastMoveTime: performance.now(),
			velocityX: 0,
			velocityY: 0,
			button: modalButton,
			isDoubleTap,
			startedOnImage: event.target === MODAL_IMAGE
				|| event.target === MODAL_IMAGE_CONTAINER
				|| event.target === MODAL,
			mode: null
		};
		const gesture = MODAL_GESTURE;
		if (event.pointerType !== 'mouse' && gesture.startedOnImage) {
			gesture.longPressTimer = setTimeout(() => {
				if (MODAL_GESTURE !== gesture || gesture.mode || !IS_MODAL_ACTIVE) return;
				gesture.mode = 'contextmenu';
				suppressGhostClicksAfterRelease();
				showCurrentModalContextMenu({
					pointerId: event.pointerId,
					clientX: event.clientX,
					clientY: event.clientY
				});
			}, 400);
		}
		// FIX: capturing the pointer on MODAL re-targets pointerup (and therefore the `click`) to MODAL itself, so the
		// onclick of the close / next / previous buttons never fired: "buttons don't react on the first touch".
		// Touch pointers are implicitly captured by the touched element anyway, so only capture for gestures that start
		// outside the buttons (needed for dragging a mouse outside the window).
		if (!modalButton) {
			try {
				MODAL.setPointerCapture(event.pointerId);
			} catch (error) {
				// pointer already gone, nothing to capture
			}
		}
	});

	MODAL.addEventListener('pointermove', function (event) {
		const gesture = MODAL_GESTURE;
		if (!gesture || event.pointerId !== gesture.pointerId) return;
		const deltaX = event.clientX - gesture.startX;
		const deltaY = event.clientY - gesture.startY;
		if (!gesture.mode && Math.hypot(deltaX, deltaY) > 8) {
			clearTimeout(gesture.longPressTimer);
			if (gesture.isDoubleTap && Math.abs(deltaY) > Math.abs(deltaX)) {
				gesture.mode = 'zoom';
			} else if (event.pointerType === 'mouse') {
				gesture.mode = 'pan';
			} else if (IS_VIEWER_ZOOMED) {
				const panLimits = getModalPanLimits();
				const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
				const atPanEdge = horizontal
					? (deltaX > 0 && gesture.startPanX >= panLimits.x - 1)
						|| (deltaX < 0 && gesture.startPanX <= -panLimits.x + 1)
					: (deltaY > 0 && gesture.startPanY >= panLimits.y - 1)
						|| (deltaY < 0 && gesture.startPanY <= -panLimits.y + 1);
				gesture.mode = atPanEdge ? 'navigate' : 'pan';
			} else {
				gesture.mode = 'swipe';
			}
		}

		if (gesture.mode === 'zoom') {
			setModalImageScale(
				gesture.startScale * Math.exp(deltaY / Math.max(1, MODAL_IMAGE_CONTAINER.clientHeight) * 5),
				gesture.startX,
				gesture.startY,
				gesture.startScale,
				gesture.startPanX,
				gesture.startPanY
			);
		} else if (gesture.mode === 'pan') {
			MODAL_IMAGE_PAN_X = gesture.startPanX + deltaX;
			MODAL_IMAGE_PAN_Y = gesture.startPanY + deltaY;
			renderModalImage();
		}
		if (gesture.mode === 'pan') {
			const now = performance.now();
			const elapsed = Math.max(1, now - gesture.lastMoveTime);
			gesture.velocityX = gesture.velocityX * 0.7 + ((event.clientX - gesture.lastX) / elapsed) * 0.3;
			gesture.velocityY = gesture.velocityY * 0.7 + ((event.clientY - gesture.lastY) / elapsed) * 0.3;
			gesture.lastX = event.clientX;
			gesture.lastY = event.clientY;
			gesture.lastMoveTime = now;
		}
	});

	function finishModalGesture(event) {
		const gesture = MODAL_GESTURE;
		if (!gesture || event.pointerId !== gesture.pointerId) return;
		MODAL_GESTURE = null;
		clearTimeout(gesture.longPressTimer);
		const deltaX = event.clientX - gesture.startX;
		const deltaY = event.clientY - gesture.startY;
		const moved = Math.hypot(deltaX, deltaY) > 8;

		if (gesture.mode === 'contextmenu') return;
		if (gesture.mode === 'zoom') return;
		if (gesture.mode === 'navigate') {
			const direction = Math.abs(deltaX) > Math.abs(deltaY)
				? (deltaX > 0 ? 'right' : 'left')
				: (deltaY > 0 ? 'down' : 'up');
			modalSwipeHandler(direction, true);
			return;
		}
		if (gesture.mode === 'pan') {
			if (performance.now() - gesture.lastMoveTime < 50) {
				startModalPanInertia(gesture.velocityX, gesture.velocityY);
			}
			return;
		}
		if (gesture.button && !moved) {
			return;
		}
		if (gesture.isDoubleTap && !moved) {
			clearTimeout(MODAL_TAP_TIMER);
			MODAL_LAST_TAP = null;
			cycleModalZoomMode();
			return;
		}
		if (moved) {
			MODAL_LAST_TAP = null;
			// FIX: the pointer event was passed as `navigateFromPanEdge` (always truthy), which disabled the
			// "ignore swipes while zoomed" guard inside modalSwipeHandler
			if (Math.abs(deltaY) > SWIPE_THRESHOLD) {
				modalSwipeHandler(deltaY > 0 ? 'down' : 'up', false);
			} else if (Math.abs(deltaX) > SWIPE_THRESHOLD) {
				modalSwipeHandler(deltaX > 0 ? 'right' : 'left', false);
			}
			return;
		}

		if (gesture.startedOnImage && event.pointerType === 'mouse') {
			MODAL_LAST_TAP = { time: Date.now(), x: event.clientX, y: event.clientY, pointerType: event.pointerType };
			MODAL_TAP_TIMER = setTimeout(() => {
				MODAL_LAST_TAP = null;
				closeModal();
			}, DOUBLE_CLICK_TIMEOUT);
		}

		if (gesture.startedOnImage && event.pointerType !== 'mouse') {
			MODAL_LAST_TAP = { time: Date.now(), x: event.clientX, y: event.clientY, pointerType: event.pointerType };
			MODAL_TAP_TIMER = setTimeout(() => {
				toggleModalControlsTransparency();
				MODAL_LAST_TAP = null;
			}, DOUBLE_TAP_TIMEOUT);
		}
	}

	MODAL.addEventListener('pointerup', finishModalGesture);
	MODAL.addEventListener('pointercancel', function (event) {
		if (MODAL_GESTURE?.pointerId === event.pointerId) {
			clearTimeout(MODAL_GESTURE.longPressTimer);
			MODAL_GESTURE = null;
		}
	});

	MODAL.addEventListener('contextmenu', function (event) {
		if (!IS_MODAL_ACTIVE || MODAL_VIDEO_CONTAINER.style.display === 'block') return;
		event.preventDefault();
		if (event.button === 2 || event.pointerType === 'mouse') {
			showCurrentModalContextMenu();
		}
	});

	MODAL.addEventListener('wheel', function (event) {
		if (!IS_MODAL_ACTIVE || MODAL_VIDEO_CONTAINER.style.display === 'block' || !MODAL_IMAGE.naturalWidth) return;
		event.preventDefault();
		const isNewWheelBurst = !MODAL_WHEEL_BURST_ACTIVE;
		if (!MODAL_WHEEL_BURST_ACTIVE) {
			MODAL_WHEEL_BURST_ACTIVE = true;
			MODAL_WHEEL_BURST_STARTED_ZOOMED = IS_VIEWER_ZOOMED;
		}
		clearTimeout(MODAL_WHEEL_BURST_TIMER);
		MODAL_WHEEL_BURST_TIMER = setTimeout(() => {
			MODAL_WHEEL_BURST_ACTIVE = false;
			MODAL_WHEEL_BURST_STARTED_ZOOMED = false;
		}, 250);

		if (!event.ctrlKey) {
			if (event.deltaY > 0) {
				if (event.shiftKey) {
					if (GLOBAL_TRAVERSAL_MODE) showNextImageFromSearch();
					else showNextImage();
				} else if (GLOBAL_TRAVERSAL_MODE) showNextImage();
				else showNextImageFromSearch();
			} else {
				if (event.shiftKey) {
					if (GLOBAL_TRAVERSAL_MODE) showPreviousImageFromSearch();
					else showPreviousImage();
				} else if (GLOBAL_TRAVERSAL_MODE) showPreviousImage();
				else showPreviousImageFromSearch();
			}
			return;
		}

		if (event.deltaY > 0 && !IS_VIEWER_ZOOMED) {
			if (!MODAL_WHEEL_BURST_STARTED_ZOOMED) closeModal();
			return;
		}
		setModalImageScale(MODAL_IMAGE_SCALE * Math.exp(-event.deltaY * 0.002), event.clientX, event.clientY);
	}, { passive: false });

	// SIDEBAR EVENTS

	let SIDEBAR_START_X = 0;
	let SIDEBAR_ACTIVE_POINTER_ID = null;

	SIDEBAR.addEventListener('pointerdown', function (event) {
		// event.preventDefault();
		// showPopup('pointerdown');
		// console.log(`🔽 pointer down, LONG_PRESS_TIMEOUT: ${LONG_PRESS_TIMEOUT}, LONG_PRESS_ACTIVATED: ${SIDEBAR_LONG_PRESS_ACTIVATED}`);
		// Ignore secondary buttons (right click, etc.)
		if (event.button !== 0) {
			// console.log('secondary button, ignored');
			return;
		};

		SIDEBAR_ACTIVE_POINTER_ID = event.pointerId;
		SIDEBAR_START_X = event.clientX;

		// console.log(`🚫 pointer down, LONG_PRESS_TIMEOUT: ${LONG_PRESS_TIMEOUT}, LONG_PRESS_ACTIVATED: ${SIDEBAR_LONG_PRESS_ACTIVATED}`);
	});

	SIDEBAR.addEventListener('pointerup', function (event) {
		// console.log('pointer up');
		if (event.pointerId !== SIDEBAR_ACTIVE_POINTER_ID) {
			// console.log('pointer changed, ignored');
			return
		};

		SIDEBAR_ACTIVE_POINTER_ID = null;
		const deltaX = event.clientX - SIDEBAR_START_X;
		if (Math.abs(deltaX) > SWIPE_THRESHOLD) {
			// showPopup(`🔺deltaX: ${deltaX}`);
			resultsContainerSwipeHandler(deltaX > 0 ? 'right' : 'left', event);
			return;
		}
	});

	SIDEBAR.addEventListener('pointercancel', function (event) {
		if (event.pointerId === SIDEBAR_ACTIVE_POINTER_ID) {
			SIDEBAR_ACTIVE_POINTER_ID = null;
		}
	});

	// resize observer on SIDEBAR
	const resizeObserver = new ResizeObserver(entries => {
		// update the css variable --sidebar-width
		document.documentElement.style.setProperty('--sidebar-width', `${entries[0].target.offsetWidth}px`);
	});
	resizeObserver.observe(SIDEBAR);

	// activate the appropriate sort button
	const sortByParam = QUERY_PARAMS.sortBy;
	const sortAscParam = QUERY_PARAMS.sortAsc;

	if (sortByParam === 'path' && sortAscParam === 'true')
		document.getElementById('sortByPathAsc').classList.add('active');
	else if (sortByParam === 'path' && sortAscParam === 'false')
		document.getElementById('sortByPathDesc').classList.add('active');
	else if (sortByParam === 'name' && sortAscParam === 'true')
		document.getElementById('sortByNameAsc').classList.add('active');
	else if (sortByParam === 'name' && sortAscParam === 'false')
		document.getElementById('sortByNameDesc').classList.add('active');
	else if (sortByParam === 'size' && sortAscParam === 'true')
		document.getElementById('sortBySizeAsc').classList.add('active');
	else if (sortByParam === 'size' && sortAscParam === 'false')
		document.getElementById('sortBySizeDesc').classList.add('active');
	else if (sortByParam === 'modifiedTime' && sortAscParam === 'true')
		document.getElementById('sortByModifiedTimeAsc').classList.add('active');
	else if (sortByParam === 'modifiedTime' && sortAscParam === 'false')
		document.getElementById('sortByModifiedTimeDesc').classList.add('active');
	else if (sortByParam === 'dimensions' && sortAscParam === 'true')
		document.getElementById('sortByDimensionsAsc').classList.add('active');
	else if (sortByParam === 'dimensions' && sortAscParam === 'false')
		document.getElementById('sortByDimensionsDesc').classList.add('active');


	// Directory Tree Events
	const folderTree = document.getElementById('folderTree');
	let folderPress = null;
	let suppressedFolderLabel = null;
	let clearSuppressedFolderLabelTimer;

	folderTree.addEventListener('pointerdown', event => {
		if (event.button !== 0) return;
		const folderLabel = event.target instanceof Element ? event.target.closest('.folder-label') : null;
		if (!folderLabel) return;

		folderPress = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			folderLabel,
			timer: setTimeout(() => {
				if (folderPress?.pointerId !== event.pointerId) return;
				suppressedFolderLabel = folderLabel;
				clearTimeout(clearSuppressedFolderLabelTimer);
				clearSuppressedFolderLabelTimer = setTimeout(() => {
					suppressedFolderLabel = null;
				}, 1000);
				// FIX: the menu opens right under the finger; releasing it sent a click to the menu item below
				// (or to the folder label), running a second action from the same touch
				suppressGhostClicksAfterRelease();
				showFolderTreeContextMenu(folderLabel, event.clientX, event.clientY);
			}, 500)
		};
	});

	folderTree.addEventListener('pointermove', event => {
		if (!folderPress || event.pointerId !== folderPress.pointerId) return;
		if (Math.hypot(event.clientX - folderPress.startX, event.clientY - folderPress.startY) > 10) {
			clearTimeout(folderPress.timer);
			folderPress = null;
		}
	});

	['pointerup', 'pointercancel', 'pointerleave'].forEach(type => {
		folderTree.addEventListener(type, event => {
			if (!folderPress || (event.pointerId != null && event.pointerId !== folderPress.pointerId)) return;
			clearTimeout(folderPress.timer);
			folderPress = null;
		});
	});

	folderTree.addEventListener('contextmenu', event => {
		const folderLabel = event.target instanceof Element ? event.target.closest('.folder-label') : null;
		if (!folderLabel) return;
		event.preventDefault();
		clearTimeout(folderPress?.timer);
		folderPress = null;
		suppressGhostClicksAfterRelease();
		showFolderTreeContextMenu(folderLabel, event.clientX, event.clientY);
	});

	document.addEventListener('pointerdown', event => {
		const menu = document.getElementById('folderTreeContextMenu');
		if (menu && !menu.contains(event.target)) menu.hidden = true;
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape') {
			const menu = document.getElementById('folderTreeContextMenu');
			if (menu) menu.hidden = true;
		}
	});

	folderTree.addEventListener('click', function (event) {
		const clickedFolderLabel = event.target instanceof Element ? event.target.closest('.folder-label') : null;
		if (clickedFolderLabel && clickedFolderLabel === suppressedFolderLabel) {
			event.preventDefault();
			event.stopPropagation();
			suppressedFolderLabel = null;
			clearTimeout(clearSuppressedFolderLabelTimer);
			return;
		}
		if (event.target?.classList?.contains('folder-link')) {
			event.preventDefault();
			newSearch(event.target?.dataset?.folderPath);

			document.querySelector('.currentPath')?.classList.remove('currentPath');
			event.target?.closest('.folder-label')?.classList.add('currentPath');
			event.target?.closest('.folder-label')?.classList.add('open');
			event.target?.closest('.folder-label')?.nextElementSibling?.classList.remove('collapsed');

		} else if (event.target?.classList?.contains('folder-label')) {
			// open / close tree
			event.target.classList.toggle('open');
			event.target.nextElementSibling.classList.toggle('collapsed');
		}

		// console.log(event.target?.classList);
		// console.log(event.target?.dataset?.folderPath);

	})
});


// Keyboard shortcuts
document.addEventListener('keydown', function (event) {
	const focusedElement = document.activeElement;

	// Global Hotkeys DONT add keys here that are used for text input
	switch (event.key) {
		case 'F2':
			toggleSidebar();
			document.getElementById('renameBulkInput').focus();
			break;
		case 'F3':
			event.preventDefault();
			document.getElementById('searchText').focus();
			break;
		case 'F4':
			toggleSidebar();
			event.preventDefault();
			document.getElementById('appendToNameInput').focus();
			break;
		case 'Escape':
			// defocus text field if active
			const isTextField = focusedElement instanceof HTMLTextAreaElement
				|| focusedElement instanceof HTMLElement && focusedElement.isContentEditable
				|| focusedElement instanceof HTMLInputElement
				&& ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(focusedElement.type);
			if (isTextField) {
				focusedElement.blur();
				event.preventDefault();
			}
			if (IS_MODAL_ACTIVE) {
				if (MODAL_FULLSCREEN_REQUESTED && document.fullscreenElement === MODAL) {
					event.preventDefault();
				}
				closeModal();
			} else if (SIDEBAR?.classList.contains('open') && !SIDEBAR_PINNED) {
				closeSidebar();
			} else {
				deselectAllImages();
			}
			break;
		default:
			break;
	}

	// Hotkeys which dont work when a text field is active:
	if (focusedElement.nodeName === 'INPUT') {
		// console.log('Currently focused element is an input field');
		return
	} else switch (event.key) {
		case 'a':
			event.preventDefault();
			if (event.ctrlKey) {
				if (ALL_FILES_SELECTED) {
					deselectAllImages();
				} else {
					selectAllImages();
				}
				ALL_FILES_SELECTED = !ALL_FILES_SELECTED;
			} else {
				if (IS_MODAL_ACTIVE && !event.shiftKey) {
					if (GLOBAL_TRAVERSAL_MODE) showPreviousImage();
					else showPreviousImageFromSearch();
				} else if (IS_MODAL_ACTIVE && event.shiftKey) {
					if (GLOBAL_TRAVERSAL_MODE) showPreviousImageFromSearch();
					else showPreviousImage();
				} else {
					// Append mode
					toggleSidebar();
					document.getElementById('appendToNameInput').focus();
				}
			}
			break;
		case 'r':
			event.preventDefault();
			toggleSidebar();
			document.getElementById('removeFromNameInput').focus();
			return;
		case 'p':
		case 'z':
			event.preventDefault();
			toggleSidebar();
			document.getElementById('prependToNameInput').focus();
			return;
		case 'm':
		case 'x':
			event.preventDefault();
			toggleSidebar();
			document.getElementById('moveFilesInput').focus();
			return;
		case 'i':
			if (IS_MODAL_ACTIVE) {
				toggleModalControlsTransparency();
			} else {
				invertSelection();
			}
			break;
		case 'f':
			goFullscreen()
			break;
		case 's':
			shuffleToggle();
			break;
		case '1':
			event.preventDefault();
			toggleSort('path', document.getElementById('sortByPathAsc'));
			break;
		case '2':
			event.preventDefault();
			toggleSort('name', document.getElementById('sortByNameAsc'));
			break;
		case '3':
			event.preventDefault();
			toggleSort('size', document.getElementById('sortBySizeAsc'));
			break;
		case '4':
			event.preventDefault();
			toggleSort('modifiedTime', document.getElementById('sortByModifiedTimeAsc'));
			break;
		case '5':
			event.preventDefault();
			toggleSort('dimensions', document.getElementById('sortByDimensionsAsc'));
			break;
		case 't':
			document.documentElement.scrollTop = 0;
			break;
		case 'm':
			event.preventDefault();
			document.getElementById('moveFilesInput').focus();
			break;
		case 'g':
			document.getElementById('globalTraversalModeCheckbox').click();
			break;
		case 'ArrowRight':
		case 'd':
			if (IS_MODAL_ACTIVE && !event.shiftKey) {
				if (GLOBAL_TRAVERSAL_MODE) showNextImage();
				else showNextImageFromSearch();
			} else if (IS_MODAL_ACTIVE && event.shiftKey) {
				if (GLOBAL_TRAVERSAL_MODE) showNextImageFromSearch();
				else showNextImage();
			} else {
				const slider = document.getElementById('slider');
				slider.stepUp();
				slider.dispatchEvent(new Event('change'));
			}
			break;
		case 'ArrowLeft':
			if (IS_MODAL_ACTIVE && !event.shiftKey) {
				if (GLOBAL_TRAVERSAL_MODE) showPreviousImage();
				else showPreviousImageFromSearch();
			} else if (IS_MODAL_ACTIVE && event.shiftKey) {
				if (GLOBAL_TRAVERSAL_MODE) showPreviousImageFromSearch();
				else showPreviousImage();
			} else {
				const slider = document.getElementById('slider');
				slider.stepDown();
				slider.dispatchEvent(new Event('change'));
			}
			break;
		case 'Delete':
			event.preventDefault();
			if (IS_MODAL_ACTIVE) {
				imageLinkRelative = decodeURIComponent(document.getElementById('image' + CURRENT_IMAGE_ID_NUM).dataset.src);
				// console.log(`imageLinkRelative: ${imageLinkRelative}`);
				deleteFile(imageLinkRelative, CURRENT_IMAGE_ID_NUM);
				showNextImageFromSearch();
			} else {
				// bulk deletion (of selected files)
				moveRenameFiles("delete");
			}
			break;
		default:
			break;
	}
});

let PREVIOUS_SCROLL_POSITION = 0;
let SCROLL_TIMEOUT;
// stuff to do on scroll 
// this one causes the header to show/hide when using scrollIntoView on elements hence using wheel and touchmove instead
// window.addEventListener('scroll', function (event) {
// 	const currentScrollPosition = window.scrollY;

// 	if (SCROLL_TIMEOUT) {
// 		// to prevent thrashing this function
// 		PREVIOUS_SCROLL_POSITION = currentScrollPosition;
// 		return;
// 	}


// 	if (currentScrollPosition > PREVIOUS_SCROLL_POSITION) {
// 		// console.log("scrolling down");
// 		// Scrolling down - hide header
// 		HEADER.classList.remove('pinned');
// 		HEADER.classList.add('unpinned');

// 		// remove focus from the search bar
// 		if (HEADER.contains(document.activeElement)) {
// 			document.activeElement.blur();
// 		}
// 	} else {
// 		// console.log("scrolling up");
// 		// Scrolling up - show header
// 		HEADER.classList.remove('unpinned');
// 		HEADER.classList.add('pinned');
// 	}
// 	SCROLL_TIMEOUT = setTimeout(function () {
// 		// this prevents the header from re-showing instantly
// 		SCROLL_TIMEOUT = null;
// 	}, 500)
// });

// add event listener for mousewheel
window.addEventListener('wheel', function (event) {
	// console.log(event.deltaY);
	if (IS_MODAL_ACTIVE) return;
	if (event.deltaY > 0) {
		// Scrolling down - hide header
		HEADER.classList.remove('pinned');
		HEADER.classList.add('unpinned');
	} else {
		// Scrolling up - show header
		HEADER.classList.remove('unpinned');
		HEADER.classList.add('pinned');
	}
});

// FIX: screen.orientation is missing on some browsers; the TypeError aborted the rest of the script (every top-level
// listener registered below this line would silently never exist)
screen.orientation?.addEventListener("change", (event) => {
	scrollToCurrentImage();
});

function goFullscreen() {
	const toggleButton = document.getElementById('fullscreenButton');

	if (document.fullscreenElement !== null) {
		toggleButton.innerText = '◹'
		document.exitFullscreen();
	} else {
		toggleButton.innerText = '◺'
		document.documentElement.requestFullscreen();
	}
}

function showAtActualScale(index) {
	// window.alert(index);
	let imageid = 'image' + index;
	let image = document.getElementById(imageid);

	let headingDiv = document.querySelector('.headingDiv');

	if (image.style.maxHeight !== 'fit-content') {
		image.style.maxHeight = 'fit-content'
	} else {
		image.style.maxHeight = '99%'
	}
}

function showAllImagesAtActualSize() {
	let resultFiles = document.querySelectorAll('.resultFile');
	// console.log(resultFiles.length);
	resultFiles.forEach(resultFile => {
		resultFile.style.minHeight = '0';
		resultFile.style.maxHeight = 'fit-content';
	});
}

function showAllImagesStreched() {
	let resultFiles = document.querySelectorAll('.resultFile');
	// console.log(resultFiles.length);
	resultFiles.forEach(resultFile => {
		resultFile.style.minHeight = '99%';
		resultFile.style.maxHeight = '99%';
	});
}

function showAllImagesAtDefaultScale() {
	let resultFiles = document.querySelectorAll('.resultFile');
	// console.log(resultFiles.length);
	resultFiles.forEach(resultFile => {
		resultFile.style.minHeight = '75%';
		resultFile.style.maxHeight = '99%';
	});
}

function shuffleToggle() {
	const queryParams = new URLSearchParams(window.location.search);
	const sortByParam = queryParams.get('sortBy');
	if (sortByParam === 'shuffle') {
		queryParams.set('sortBy', 'path');
	} else {
		queryParams.set('sortBy', 'shuffle');
	}
	const newUrl = `${window.location.pathname}?${queryParams.toString()}`;
	window.history.replaceState({}, '', newUrl);
	window.location.reload();
}

function removeImageLinksAndSave() {
	// Get all the img elements on the page
	const images = document.querySelectorAll('.contentLink');

	// Loop through each img element and store its href attribute value in a data attribute
	for (const image of images) {
		if (image.hasAttribute('href')) {
			image.setAttribute('data-original-href', image.getAttribute('href'));
			image.removeAttribute('href');
		}
	}
}

// Return a function to restore the original href attribute values
function restoreImageLinks() {
	const images = document.querySelectorAll('.contentLink');
	// Loop through each img element and restore its href attribute value from the data attribute
	for (const image of images) {
		const originalHref = image.getAttribute('data-original-href');
		if (originalHref) {
			image.setAttribute('href', originalHref);
			image.removeAttribute('data-original-href');
		}
	}
}

function refreshDB() {

	const refreshDBButton = document.getElementById('refreshDBButton');
	refreshDBButton.classList.add('processing');

	fetch('/refreshDB')
		.then(response => {
			if (response.ok) {
				console.log('Database refreshed successfully');
				refreshDBButton.classList.add('success');
				refreshDBButton.classList.remove('processing');
				refreshDBButton.classList.remove('default');
				setTimeout(() => {
					refreshDBButton.classList.remove('success');
					refreshDBButton.classList.add('default');
				}, 3000);
			} else {
				refreshDBButton.classList.add('error');
				refreshDBButton.classList.remove('default');
				refreshDBButton.classList.remove('processing');
				setTimeout(() => {
					refreshDBButton.classList.remove('error');
					refreshDBButton.classList.add('default');
				}, 3000);
				throw new Error('Error refreshing database');
			}
		})
		.catch(error => {
			console.error(error);
		});
}

function switchToTileView() {
	const currenturl = document.location.href;
	if (!currenturl.includes('view=tiles')) {
		window.location.href += '&view=tiles'
	}
}

function updateMultiplier(slider) {
	// console.log('slider position');
	// console.log(slider.value);
	sessionStorage.sliderValue = parseFloat(slider.value);
	localStorage.sliderValue = parseFloat(slider.value);
	changeTileSize();
}

// let SLIDER_TIMEOUT;
function changeTileSize() {
	const results = document.querySelectorAll('.result');
	const imageSidebars = document.querySelectorAll('.imageSidebar');

	if (sessionStorage.sliderValue) {
		MULTIPLIER = sessionStorage.sliderValue;
	} else if (localStorage.sliderValue) {
		MULTIPLIER = localStorage.sliderValue;
	} else {
		MULTIPLIER = 1;
	}

	// Loop over all the result elements
	results.forEach(result => {
		// Get the current width and flex-grow values
		const defaultWidth = parseFloat(result.getAttribute('data-width'));

		// Calculate the new width and flex-grow values based on the multiplier
		const newWidth = defaultWidth * MULTIPLIER;

		// Set the new values on the element's style
		result.style.width = `${newWidth}rem`;
		result.style.flexGrow = newWidth;

	});
	// Loop over each element in imageSidebar to set display property
	imageSidebars.forEach(imageSidebar => {
		if (MULTIPLIER < 1) {
			imageSidebar.classList.add('minimized');
		} else {
			imageSidebar.classList.remove('minimized');
		}
	});
	// console.log("MULTIPLIER: " + MULTIPLIER);

	// scroll to last viwed image
	setTimeout(() => {
		const lastViewedImage = document.getElementById(LAST_VIEWED_IMAGE_ID);
		if (lastViewedImage) {
			lastViewedImage.scrollIntoView({
				// behavior: 'smooth',
				block: "center",
				inline: "nearest"
			});
			animateImage(lastViewedImage.id, 600, 'flash-image');
		}
	}, 500);
}

// set page to 1 on every page load
let CURRENT_PAGE_NUMBER = 1;
const RESULTS = document.querySelector('.results')
let IS_LOADING = false;
let HAS_MORE_RESULTS = true;

function toggleSort(sortBy, sortButton) {
	const urlParams = new URLSearchParams(window.location.search);
	const currentSortBy = urlParams.get('sortBy');
	const currentSortAsc = urlParams.get('sortAsc');
	const sortAsc = currentSortBy === sortBy
		? currentSortAsc !== 'true'
		: !sortButton.id.endsWith('Desc');
	const activeSortButton = document.getElementById(
		sortButton.id.replace(/(Asc|Desc)$/, sortAsc ? 'Asc' : 'Desc')
	);

	newSearch(null, sortBy, sortAsc, activeSortButton);
}

function newSearch(searchText, sortBy, sortAsc, sortButton) {
	// console.log('newSearch');
	IS_LOADING = true;
	HAS_MORE_RESULTS = true;
	const pagesLoadedBeforeNewSearch = CURRENT_PAGE_NUMBER;
	CURRENT_PAGE_NUMBER = 1;

	resetSelectionState();
	LAST_VIEWED_IMAGE_ID = null;

	const nextOfMaxSelectedImageSrc = document.getElementById(`image${MAX_SELECTED_IMAGE_INDEX + 1}`)?.dataset.src;

	const urlParams = new URLSearchParams(window.location.search);

	let sortUnchanged = false;

	if (sortBy == urlParams.get('sortBy') && sortBy != 'shuffle'
		&& sortAsc?.toString() == urlParams.get('sortAsc')?.toString()) {
		sortUnchanged = true;
	}

	if (!searchText) searchText = urlParams.get('searchText');
	if (!sortBy) sortBy = urlParams.get('sortBy') || 'shuffle';
	if (sortAsc === null) sortAsc = urlParams.get('sortAsc') || true;

	const url = new URL(window.location.href);
	url.searchParams.set('searchText', searchText);
	url.searchParams.set('sortBy', sortBy);
	url.searchParams.set('sortAsc', sortAsc);
	url.searchParams.set('view', 'tiles');
	document.title = `${searchText?.replace('\\images\\', '')} - NodeGal`;
	window.history.pushState({}, '', url);

	// console.log(`searchText: ${encodeURIComponent(searchText)}, sortBy: ${sortBy}, sortAsc: ${sortAsc}`);

	fetch(`/search?searchText=${encodeURIComponent(searchText)}&sortBy=${sortBy}&sortAsc=${sortAsc}&spaMode=true`)
		.then(response => response.text())
		.then(html => {
			showPopup(`Loading...`, 'info', 1000);
			document.documentElement.scrollTop = 0;

			const tempDiv = document.createElement('div');
			tempDiv.innerHTML = html;

			const fragment = document.createDocumentFragment();
			fragment.append(...tempDiv.children);

			RESULTS.innerHTML = '';
			RESULTS.appendChild(fragment);

			// update counts of images and pages
			document.getElementById('loadedImageCount').textContent = document.querySelectorAll('.result').length;
			document.getElementById('totalResultCount').textContent = document.getElementById('resultsData').dataset.totalResultCount;
			document.getElementById('pageNumber').textContent = '1';
			document.getElementById('totalPages').textContent = document.getElementById('resultsData').dataset.totalPages;
			window.totalPages = parseInt(document.getElementById('resultsData').dataset.totalPages);

			// activate the appropriate sort button
			if (sortButton) {
				document.querySelectorAll('.sortButton.active').forEach(element => {
					element.classList.remove('active');
				});
				sortButton.classList.add('active');
			}

		})
		.catch(error => {
			console.error(`Error loading results: ${error}`);
			// handle the error appropriately
		})
		.finally(() => {
			IS_LOADING = false;
			changeTileSize();
			if (sortButton && sortUnchanged) {
				if (pagesLoadedBeforeNewSearch > 1) loadMore(null, true, pagesLoadedBeforeNewSearch);

				// flash the image next to the one last selected, lookup by nextOfMaxSelectedImageSrc
				const interval = setInterval(() => {
					if (IS_LOADING) return;

					clearInterval(interval); // ensures single execution

					const resultUpNext = document.querySelector(
						`[data-src="${nextOfMaxSelectedImageSrc}"]`
					);
					if (!resultUpNext) return;
					scrollToCurrentImage(resultUpNext.id);
				}, 500);

			}
			MAX_SELECTED_IMAGE_INDEX = -1;
		});
}

function loadMore(event, forcedLoad = false, pagesToLoad = 1) {
	const scrollPosition = window.scrollY;
	const documentHeight = document.documentElement.scrollHeight;
	const viewportHeight = window.innerHeight;

	const totalPages = window.totalPages;

	if (HAS_MORE_RESULTS && !IS_LOADING
		&& window.location.href.includes('view=tiles')
		&& ((scrollPosition >= documentHeight - (viewportHeight * 2))
			|| forcedLoad)) {
		// console.log('loadmore');
		IS_LOADING = true;
		CURRENT_PAGE_NUMBER++;
		// queryParams just passes the searchText, shuffle and view ie queryParams
		// from first search to getNextResults queries

		// console.log(`loading page number: ${CURRENT_PAGE_NUMBER}, query: ${window.location.search}`);

		fetch(`/getNextResults${window.location.search}&page=${CURRENT_PAGE_NUMBER}&multiplier=${MULTIPLIER}`)
			.then(response => response.text())
			.then(html => {
				if (CURRENT_PAGE_NUMBER >= totalPages) {
					// console.log('no more results');
					HAS_MORE_RESULTS = false;
					showPopup('Stuff no more', 'warn');
				} else {
					showPopup(`Fetching page ${CURRENT_PAGE_NUMBER} / ${totalPages}`, 'info', 3000);
				}

				// udpate page number
				const pageNumberSpan = document.getElementById('pageNumber');
				pageNumberSpan.textContent = CURRENT_PAGE_NUMBER;

				const tempDiv = document.createElement('div');
				tempDiv.innerHTML = html;

				const fragment = document.createDocumentFragment();
				fragment.append(...tempDiv.children);

				RESULTS.appendChild(fragment);

				// if SELECTION_MODE then set selectCheckbox(s) to display: block
				if (SELECTION_MODE) {
					document.querySelectorAll('.selectCheckbox').forEach(element => element.style.display = 'block');
				}

				// update image count
				const loadedImageCount = document.getElementById('loadedImageCount');
				loadedImageCount.textContent = document.querySelectorAll('.result').length;
			})
			.catch(error => {
				console.error(`Error loading more results: ${error}`);
				// handle the error appropriately
			})
			.finally(() => {
				IS_LOADING = false;
				pagesToLoad--;
				if (pagesToLoad > 1) {
					loadMore(null, forcedLoad, pagesToLoad);
				}
			});
	}
}

function deleteFile(imageLinkRelative, index) {
	// console.log(imageLinkRelative);
	// console.log(index);
	const imageId = 'image' + index;
	const url = '/moveRenameFiles';
	const formData = {
		operation: "delete",
		currentFilePaths: {
			[imageId]: imageLinkRelative
		},
		argument1: "###deleted"
	}
	// console.log(`formData: ${JSON.stringify(formData)}`);
	const options = {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json'
		},
		body: JSON.stringify(formData)
	};
	fetch(url, options)
		.then(response => response.json())
		.then(data => {
			// console.log(data);
			const newImagesData = new Map(Object.entries(data.newImagesData));
			newImagesData.forEach((newImageData, imageId) => {
				showPopup("File Deleted", "warn");
				const elementToRemove = document.getElementById("result" + index);
				if (elementToRemove) elementToRemove.style.opacity = "5%";
			});
		})
		.catch(error => {
			showPopup(error, 'error');
			console.error(`Error deleting file: ${error}`);
		});
}

// rename single image/file
function setResultFilePath(image, filePath) {
	const encodedPath = encodeURIComponent(filePath);
	image.src = encodedPath;
	image.dataset.src = encodedPath;
}

function showRenameDialog(button) {
	if (button.nextSibling.classList.contains('renameDialog')) {
		const renameDialog = button.nextSibling;
		if (renameDialog.open) {
			renameDialog.close();
		} else {
			renameDialog.show();
			const newFileNameInput = renameDialog.querySelector('.newFileName');
			newFileNameInput.select();
		}

		// yes the dialogs can be submitted too
		renameDialog.onsubmit = function (event) {
			event.preventDefault(); // else the form will submit normally and reload the page
			const renameForm = renameDialog.querySelector('.renameForm');
			const idNum = renameForm.idNum.value;
			const imageId = 'image' + idNum;
			let imageLinkRelative = renameForm.currentFilePath.value;
			const newFileName = renameForm.newFileName.value.trim();
			const url = '/moveRenameFiles';
			const formData = {
				operation: 'rename',
				currentFilePaths: {
					[imageId]: imageLinkRelative
				},
				argument1: newFileName
			}
			// console.log(`form data: ${JSON.stringify(formData)}`);
			const options = {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(formData)
			};

			fetch(url, options)
				.then(response => response.json())
				.then(data => {
					// console.log(`response: ${JSON.stringify(data)}`);
					const successCount = data.successCount;
					const failCount = data.failCount;
					const newImagesData = new Map(Object.entries(data.newImagesData));
					newImagesData.forEach((newImageData, imageId) => {
						const image = document.getElementById(imageId);
						if (newImageData === 'fail') {
							image.classList.add('renameFailed')
						} else {
							imageLinkRelative = newImageData.newFilePathRelative;
							setResultFilePath(image, imageLinkRelative);
							if (SELECTED_IMAGES.has(imageId)) {
								SELECTED_IMAGES.set(imageId, imageLinkRelative);
							}
							const resultDiv = document.getElementById("result" + idNum);
							const imageSidebar = resultDiv.querySelector('.imageSidebar');
							imageSidebar.innerHTML = newImageData.newImageDetails;
						}
					})
					showPopup(`Renamed ${successCount} files`, 'info')
					if (failCount !== 0) {
						showPopup(`Failed ${failCount} files`, 'error')
					}
				})
				.catch(error => {
					showPopup(error, 'error');
					// console.log(error);
				});

			renameDialog.close();
		}
	}
}

function pauseOtherVideos(videoElement) {
	// console.log('pause other videos 2');
	// console.log(videoElement);
	const videosList = document.querySelectorAll('video');
	if (videoElement) {
		videosList.forEach(video => {
			if (!video.paused && video !== videoElement) {
				video.pause();
			}
		});
	}
}

function showPopup(message, level, timeout) {
	const popupContainer = document.getElementById('popupContainer');
	popupContainer.style.visibility = 'visible';

	if (!timeout) {
		timeout = 2000;
	}
	// Create the popup element
	const popup = document.createElement('div');
	const popupMessage = document.createElement('span');
	const closeButton = document.createElement('button');
	let dismissalTimer;
	const finishDismissal = () => {
		clearTimeout(dismissalTimer);
		popup.remove();
		if (popupContainer.children.length === 0) {
			popupContainer.style.visibility = 'hidden';
		}
	};
	const dismissPopup = () => {
		if (popup.classList.contains('is-dismissing')) {
			return;
		}
		popup.classList.add('is-dismissing');
		dismissalTimer = setTimeout(finishDismissal, 250);
	};

	popup.addEventListener('animationend', event => {
		if (event.animationName === 'popup-exit') {
			finishDismissal();
		}
	});
	popupMessage.textContent = message;
	closeButton.type = 'button';
	closeButton.classList.add('popupCloseButton');
	closeButton.textContent = '\u00d7';
	closeButton.setAttribute('aria-label', 'Dismiss notification');
	closeButton.addEventListener('click', dismissPopup);

	popup.classList.add('popup');
	popup.classList.add(level);
	popup.append(popupMessage, closeButton);

	popupContainer.appendChild(popup);

	setTimeout(dismissPopup, timeout);
}

async function showModal(fileLink, firstLoad = false, target = null, navigationDirection = null) {
	// firstLoad indicates that the function was called froml clicking an image in the vertical scrolling list, so preloading should not be applied

	// release focus if its an input element so arrow keys can work
	if (document.activeElement.nodeName === 'INPUT') {
		document.activeElement.blur();
	}
	const previousImagePath = CURRENT_IMAGE_PATH;
	const wasModalActive = IS_MODAL_ACTIVE;
	let openTransitionFinished = Promise.resolve();
	if (!wasModalActive && MODAL_FULLSCREEN_ENABLED) {
		MODAL_OPEN_PENDING = true;
		await requestModalFullscreen();
		MODAL_OPEN_PENDING = false;
	}

	if (navigationDirection && previousImagePath) {
		const reverseDirection = navigationDirection === 'next' ? 'previous' : 'next';
		cacheModalNeighbor(previousImagePath, navigationDirection, fileLink, false);
		cacheModalNeighbor(fileLink, reverseDirection, previousImagePath, false);
	}
	CURRENT_IMAGE_PATH = fileLink;
	if (target) {
		// used to scroll to correct position after changing tile size
		LAST_VIEWED_IMAGE_ID = target.id;
		CURRENT_IMAGE_ID_NUM = parseInt(target.id.replace('image', ''));
	}

	const isVideo = fileLink.toLowerCase().endsWith('.mp4') || fileLink.toLowerCase().endsWith('.mkv') || fileLink.toLowerCase().endsWith('.webm');
	if (isVideo) {
		MODAL_VIDEO_CONTAINER.style.display = 'block';
		MODAL_IMAGE_CONTAINER.style.display = 'none';
		MODAL_VIDEO.src = fileLink;
		MODAL_VIDEO.play();
	} else {
		MODAL_VIDEO_CONTAINER.style.display = 'none';
		MODAL_VIDEO.pause();
		MODAL_IMAGE_CONTAINER.style.display = 'block';

		if (ANIMATIONS_ENABLED) {
			target ? target.style.viewTransitionName = 'modalZoomIn' : null;
		}
		if (firstLoad) {
			if (ANIMATIONS_ENABLED) {
				let needsImageLoad = !target?.complete || !target.naturalWidth;
				target ? target.style.viewTransitionName = 'modalZoomIn' : null;
				openTransitionFinished = document.startViewTransition(() => {
					target ? target.style.viewTransitionName = '' : null;
					MODAL.style.viewTransitionName = 'modalZoomIn';
					MODAL.style.display = 'block';
					if (!needsImageLoad) installGalleryImageInModal(fileLink, target);
				}).finished.catch(() => {}).then(() => {
					MODAL.style.viewTransitionName = '';
					if (needsImageLoad && CURRENT_IMAGE_PATH === fileLink) loadModalImage(fileLink);
				});
			} else {
				MODAL.style.display = 'block';
				loadModalImage(fileLink);
			}
		} else {
			loadModalImage(fileLink);
		}
	}
	IS_MODAL_ACTIVE = true;
	if (!wasModalActive) {
		// FIX: was 300ms of silently ignored button taps. The ghost-click guard now swallows the opening tap's click,
		// so only a short safety margin is needed.
		MODAL_BUTTONS_ENABLED_AT = Date.now() + 120;
		if (firstLoad && !isVideo && ANIMATIONS_ENABLED) {
			MODAL_BUTTONS_ENABLED_AT = Infinity;
			openTransitionFinished.then(() => {
				if (CURRENT_IMAGE_PATH === fileLink) MODAL_BUTTONS_ENABLED_AT = Date.now();
			});
		}
	}

	openTransitionFinished.then(() => {
		if (CURRENT_IMAGE_PATH !== fileLink) return;

		if (!target && new URLSearchParams(window.location.search).get('sortBy') === 'path') {
			const normalizePath = path => {
				const withoutOrigin = path.replace(origin, '').replace(/^\//, '');
				return decodeURIComponent(withoutOrigin).replace(/\//g, '\\').replace(/^\\+/, '');
			};
			const currentPath = normalizePath(fileLink);
			const matchingResult = Array.from(RESULTS_CONTAINER.querySelectorAll('.resultFile'))
				.find(result => normalizePath(result.dataset.src) === currentPath);

			if (matchingResult) {
				LAST_VIEWED_IMAGE_ID = matchingResult.id;
				CURRENT_IMAGE_ID_NUM = parseInt(matchingResult.id.replace('image', ''));
				scrollToCurrentImage(matchingResult.closest('.result').id);
			}
		}

		if (firstLoad) {
			updateModalImageDetails(CURRENT_IMAGE_ID_NUM);
		} else {
			const relativeFilePath = fileLink.replace(origin, '').replace(/^\//, '');
			const modalImageDetails = document.querySelector('.modalImageDetails');
			modalImageDetails.innerHTML = '';
			fetch(`/getFileDetails?relativeFilePath=${relativeFilePath}`)
				.then(response => response.text())
				.then(html => {
					if (CURRENT_IMAGE_PATH === fileLink) modalImageDetails.innerHTML = html;
				})
				.catch(error => {
					console.error(`Error getting file details: ${error}`);
				});
		}

		preloadNeighbors(navigationDirection, fileLink);
	});
}

function areModalButtonsEnabled() {
	return Date.now() >= MODAL_BUTTONS_ENABLED_AT;
}

function closeModal() {
	if (MODAL_IS_OPENING || MODAL_IS_CLOSING) return;
	MODAL_IS_CLOSING = true;
	// FIX: if the fullscreen exit / view transition promise never settles, closing was blocked forever and every
	// swipe / close tap was silently ignored. Always release the flag after a short while.
	setTimeout(() => { MODAL_IS_CLOSING = false; }, 1500);
	// a pending single-tap "toggle controls" must not fire after the modal is gone
	clearTimeout(MODAL_TAP_TIMER);
	MODAL_LAST_TAP = null;

	if (CURRENT_IMAGE_ID_NUM != null) {
		LAST_VIEWED_IMAGE_ID = `image${CURRENT_IMAGE_ID_NUM}`;
	}
	const target = document.getElementById(`image${CURRENT_IMAGE_ID_NUM}`);

	let closeTransition = Promise.resolve();
	if (ANIMATIONS_ENABLED) {
		MODAL.style.viewTransitionName = 'modalZoomOut';
		closeTransition = document.startViewTransition(() => {
			MODAL.style.viewTransitionName = '';
			if (target)
				target.style.viewTransitionName = 'modalZoomOut';
			MODAL.style.display = 'none';
		}).finished.catch(() => {});
	} else {
		MODAL.style.display = 'none';
	}
	MODAL_VIDEO.pause();
	IS_MODAL_ACTIVE = false;
	closeTransition.finally(() => {
		if (target) target.style.viewTransitionName = '';
		exitModalFullscreen().finally(() => {
			scrollToCurrentImage();
			MODAL_IS_CLOSING = false;
		});
	});
}

function toggleSidebar(event) {
	const sidebar = document.getElementById('sidebar');
	const sidebarToggleButton = document.getElementById('sidebarToggleButton');
	let clickedElement;

	// if toggling with F2 key, this will be undefined.
	try {
		clickedElement = event.target;
	} catch (error) {

	}

	// without this the sidebar closes even if any child element is clicked
	if (clickedElement != undefined && clickedElement.id !== "sidebar" && clickedElement.id !== 'sidebarToggleButton') {
		return;
	}

	if (sidebar.classList.contains('open')) {
		closeSidebar();
	} else {
		openSidebar();
	}
}

function closeSidebar() {
	if (SIDEBAR_PINNED) {
		showPopup('Sidebar is pinned', 'info', 1000);
		return
	};
	SIDEBAR.classList.remove('open');
	SIDEBAR_TOGGLE_BUTTON.classList.remove('open');
	SIDEBAR.classList.add('close');
	SIDEBAR_TOGGLE_BUTTON.classList.add('close');

	// remove focus from sidebar
	if (SIDEBAR.contains(document.activeElement)) {
		document.activeElement.blur();
	}
}

function openSidebar() {
	SIDEBAR.classList.remove('close');
	SIDEBAR_TOGGLE_BUTTON.classList.remove('close');
	SIDEBAR.classList.add('open');
	SIDEBAR_TOGGLE_BUTTON.classList.add('open');
}

function handleSelectionCheckboxInput(selectionCheckbox) {
	if (selectionCheckbox.checked) {
		selectImage(selectionCheckbox.parentElement.querySelector('.resultFile'));
	} else {
		deselectImage(selectionCheckbox.parentElement.querySelector('.resultFile'));
	}
}

function selectImage(resultFileElement) {
	// if no selected items yet then set selectCheckbox to display: block
	if (SELECTED_IMAGES.size == 0) {
		SELECTION_MODE = true;
		document.querySelectorAll('.selectCheckbox').forEach(element => element.style.display = 'block');
	}

	// console.log('selecting image');
	SELECTED_IMAGES.set(resultFileElement.id,
		decodeURIComponent(resultFileElement.src.replace(origin, '').replace(/^\//, '')));
	resultFileElement.classList.add('selectedImage');
	LAST_SELECTED_IMAGE_INDEX = parseInt(resultFileElement.id.replace('image', ''));
	if (LAST_SELECTED_IMAGE_INDEX > MAX_SELECTED_IMAGE_INDEX) {
		MAX_SELECTED_IMAGE_INDEX = LAST_SELECTED_IMAGE_INDEX;
	}
	document.getElementById(`selectCheckbox${resultFileElement.id.replace('image', '')}`).checked = true;
	udpateSelectedFilesCount();
}

function deselectImage(resultFileElement) {
	// console.log('deselecting image');
	SELECTED_IMAGES.delete(resultFileElement.id);
	resultFileElement.classList.remove('selectedImage');
	LAST_SELECTED_IMAGE_INDEX = undefined;
	document.getElementById(`selectCheckbox${resultFileElement.id.replace('image', '')}`).checked = false;
	udpateSelectedFilesCount();

	// if no more selected files then set selectCheckbox to display: none
	if (SELECTED_IMAGES.size == 0) {
		SELECTION_MODE = false;
		document.querySelectorAll('.selectCheckbox').forEach(element => element.style.display = 'none');
	}
}

function handleRangeSelection(resultFileElement) {
	// console.log('range selection handler');

	let currentImageIndex = parseInt(resultFileElement.id.replace('image', ''));

	if (LAST_SELECTED_IMAGE_INDEX < currentImageIndex) {
		let startingIndex = LAST_SELECTED_IMAGE_INDEX;
		let endingIndex = currentImageIndex;

		for (let index = startingIndex + 1; index <= endingIndex; index++) {
			let image = document.getElementById(`image${index}`);
			if (image.classList.contains('selectedImage')) {
				deselectImage(image);
			} else {
				selectImage(image);
			}
		}
	} else if (LAST_SELECTED_IMAGE_INDEX > currentImageIndex) {
		let startingIndex = LAST_SELECTED_IMAGE_INDEX;
		let endingIndex = currentImageIndex;

		for (let index = startingIndex - 1; index >= endingIndex; index--) {
			let image = document.getElementById(`image${index}`);
			// remove localhost:3000 from the starting of image
			if (image.classList.contains('selectedImage')) {
				deselectImage(image);
			} else {
				selectImage(image);
			}
		}
	}

	// behave like no image has been selected yet
	LAST_SELECTED_IMAGE_INDEX = undefined;
	// console.log(selectedImages);
}

function selectAllImages() {
	const images = document.querySelectorAll('.resultFile');
	images.forEach(image => {
		selectImage(image);
	});
	udpateSelectedFilesCount()
}

function deselectAllImages() {
	SELECTED_IMAGES.clear()
	const images = document.querySelectorAll('.resultFile.selectedImage');
	images.forEach(image => {
		deselectImage(image);
	});
	udpateSelectedFilesCount()
}

function resetSelectionState() {
	deselectAllImages();
	SELECTION_MODE = false;
	ALL_FILES_SELECTED = false;
	LAST_SELECTED_IMAGE_INDEX = undefined;
	MAX_SELECTED_IMAGE_INDEX = -1;
	document.querySelectorAll('.selectCheckbox').forEach(element => element.style.display = 'none');
}

function invertSelection() {
	const images = document.querySelectorAll('.resultFile');
	images.forEach(image => {
		const imageId = image.id;
		if (SELECTED_IMAGES.has(imageId)) {
			deselectImage(image);
		} else {
			selectImage(image);
		}
	});
	udpateSelectedFilesCount()
}

async function downloadSelectedFiles() {
	if (SELECTED_IMAGES.size === 0) {
		showPopup('No files selected', 'warn');
		return;
	}

	const selectedPaths = Array.from(SELECTED_IMAGES.values());
	for (let index = 0; index < selectedPaths.length; index++) {
		const relativePath = selectedPaths[index];
		const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
		const encodedPath = normalizedPath.split('/').map(encodeURIComponent).join('/');
		const downloadLink = document.createElement('a');
		downloadLink.href = `/${encodedPath}`;
		downloadLink.download = normalizedPath.split('/').pop();
		document.body.appendChild(downloadLink);
		downloadLink.click();
		downloadLink.remove();

		// wait for 1 second after every 10 downloads to avoid browser limits
		if ((index + 1) % 10 === 0 && index + 1 < selectedPaths.length) {
			await new Promise(resolve => setTimeout(resolve, 1000));
		}
	}
}

function showNextImage() {
	getModalNeighbor(CURRENT_IMAGE_PATH, 'next')
		.then(nextImagePath => showModal(nextImagePath, false, null, 'next'))
		.catch(error => console.error(error));
}

function showPreviousImage() {
	getModalNeighbor(CURRENT_IMAGE_PATH, 'previous')
		.then(previousImagePath => showModal(previousImagePath, false, null, 'previous'))
		.catch(error => console.error(error));
}

function showNextImageFromSearch() {
	while (true) {
		const nextImg = RESULTS_CONTAINER.querySelector(`#image${CURRENT_IMAGE_ID_NUM + 1}`);
		if (!nextImg && HAS_MORE_RESULTS) {
			loadMore(null, true);
			break;
		}

		if (nextImg && nextImg.classList.contains('imageFile')) {
			loadModalImage(nextImg.src);
			updateModalImageDetails(nextImg.id);
			CURRENT_IMAGE_PATH = nextImg.src;
			CURRENT_IMAGE_ID_NUM++;
			break;
		} else {
			CURRENT_IMAGE_ID_NUM++;
		}

		if (!HAS_MORE_RESULTS) {
			showPopup('no more stuff to show', 'warn', 1000);
			break;
		}
	}
	scrollToCurrentImage();
}

function showPreviousImageFromSearch() {
	while (true) {
		if (CURRENT_IMAGE_ID_NUM == 0) {
			showPopup('Already at the beginning', 'warn', 2000);
			break;
		}
		const prevImg = RESULTS_CONTAINER.querySelector(`#image${CURRENT_IMAGE_ID_NUM - 1}`);
		if (prevImg && prevImg.classList.contains('imageFile')) {
			loadModalImage(prevImg.src);
			updateModalImageDetails(prevImg.id);
			CURRENT_IMAGE_PATH = prevImg.src;
			CURRENT_IMAGE_ID_NUM--;
			break;
		} else {
			CURRENT_IMAGE_ID_NUM--;
		}
	}
	scrollToCurrentImage();
}

function undoLastFileOperation() {
	fetch('/undoLastOperation', { method: 'POST' })
		.then(response => response.json())
		.then(data => {
			const restoredImages = Object.entries(data.newImagesData || {});
			restoredImages.forEach(([imageId, restoredData]) => {
				const image = document.getElementById(imageId);
				if (!image || restoredData === 'fail') return;

				setResultFilePath(image, restoredData.newFilePathRelative);
				const resultDiv = document.getElementById(`result${imageId.replace('image', '')}`);
				if (resultDiv) {
					resultDiv.style.opacity = '';
					const imageSidebar = resultDiv.querySelector('.imageSidebar');
					if (imageSidebar && restoredData.newImageDetails) {
						imageSidebar.innerHTML = restoredData.newImageDetails;
					}
				}
				if (SELECTED_IMAGES.has(imageId)) {
					SELECTED_IMAGES.set(imageId, restoredData.newFilePathRelative);
				}
			});

			if (data.successCount === 0 && data.failCount === 0) {
				showPopup('Nothing to undo', 'warn');
			} else {
				showPopup(`Undid ${data.successCount} file changes`, data.failCount ? 'warn' : 'info');
			}
		})
		.catch(error => {
			showPopup(error, 'error');
			console.error(`Error undoing file operation: ${error}`);
		});
}

function moveRenameFiles(operation) {
	let argument1;
	let argument2;
	let pattern;
	let isValid;
	// console.log(selectedImages);
	// console.log(renameBulkInput.value);

	if (SELECTED_IMAGES.size == 0) {
		showPopup('No files selected', 'warn');
		return;
	}
	switch (operation) {
		case "delete":
			break;
		case "renameBulk":
			argument1 = document.getElementById('renameBulkInput').value;
			if (!argument1) {
				showPopup('Provide a value first', 'warn');
				return;
			}
			break;
		case "appendToName":
			argument1 = document.getElementById('appendToNameInput').value;
			const appendTags = [...new Set(argument1.split(/[;,]/).map(part => part.trim()).filter(Boolean))];
			appendTags.forEach(tag => updateHistoryButtons(tag, operation));
			pattern = /^[a-zA-Z0-9 _\-,;#@$&*\(\)]*$/;
			isValid = pattern.test(argument1);
			if (!isValid) {
				showPopup('text contains disallowed characters', 'warn');
				return;
			}
			if (!argument1) {
				showPopup('Provide a value first', 'warn');
				return;
			}
			break;
		case "prependToName":
			argument1 = document.getElementById('prependToNameInput').value;
			updateHistoryButtons(argument1, operation);
			pattern = /^[a-zA-Z0-9\-_ ]*$/;
			isValid = pattern.test(argument1);
			if (!isValid) {
				showPopup('text contains disallowed characters', 'warn');
				return;
			}
			if (!argument1) {
				showPopup('Provide a value first', 'warn');
				return;
			}
			break
		case "removeFromName":
			argument1 = document.getElementById('removeFromNameInput').value;
			updateHistoryButtons(argument1, operation);
			if (!argument1) {
				showPopup('Provide a value first', 'warn');
				return;
			}
			break;
		case "replaceInName":
			argument1 = document.getElementById('textToFindInput').value;
			argument2 = document.getElementById('textToSubstituteInput').value;
			pattern = /^[a-zA-Z0-9\-_ ]*$/;
			isValid = pattern.test(argument2);
			if (!isValid) {
				showPopup('"Text to substitute" contains disallowed characters', 'warn');
				return;
			}
			if (!argument1 || !argument2) {
				showPopup('Provide a value for "Text to find" and "Text to substitute"', 'warn');
				return;
			}
			if (argument1 == argument2) {
				showPopup('"Text to find" and "Text to substitute" should be different', 'warn');
				return;
			}
			break;
		case "moveFiles":
			argument1 = document.getElementById('moveFilesInput').value;
			updateHistoryButtons(argument1, operation);
			pattern = /^[a-zA-Z0-9-_\\ ]*$/;
			isValid = pattern.test(argument1);
			if (!isValid) {
				showPopup('Folder name contains disallowed characters', 'warn');
				return;
			}
			if (!argument1) {
				showPopup('Provide a target folder', 'warn');
				return;
			}
			break;
		default:
			showPopup('Unsupported operation', 'warn');
			break;
	}

	const url = '/moveRenameFiles';
	const formData = {
		operation: operation,
		// have to convert map to an Object so it can be serialized into a JSON
		currentFilePaths: Object.fromEntries(SELECTED_IMAGES),
		argument1: argument1,
		argument2: argument2
	}
	// console.log(Object.fromEntries(selectedImages));
	const options = {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json'
		},
		body: JSON.stringify(formData)
	};

	// console.log(options.body);
	fetch(url, options)
		.then(response => response.json())
		.then(data => {
			// console.log(data);
			const successCount = data.successCount;
			const failCount = data.failCount;
			const newFoldersCreated = data.newFoldersCreated;
			const newImagesData = new Map(Object.entries(data.newImagesData));
			newImagesData.forEach((value, imageId) => {
				const image = document.getElementById(imageId);
				if (value === 'fail') {
					image.classList.add('renameFailed')
				} else if (operation != "delete") {
					const imageLinkRelative = value.newFilePathRelative;
					setResultFilePath(image, imageLinkRelative);
					SELECTED_IMAGES.set(imageId, imageLinkRelative)
					// console.log(selectedImages);
					// update image title and subtitle
					idNum = imageId.replace('image', '');
					const resultDiv = document.getElementById("result" + idNum);
					const imageSidebar = resultDiv.querySelector('.imageSidebar');
					imageSidebar.innerHTML = value.newImageDetails;
				} else {
					idNum = imageId.replace('image', '');
					elementToRemove = document.getElementById("result" + idNum);
					elementToRemove.style.opacity = "5%";
					// clear selected images
					SELECTED_IMAGES.delete(imageId);
					image.classList.remove('selectedImage');
				}
			})
			if (operation === "delete") resetSelectionState();

			if (newFoldersCreated) {
				refreshDirectoryTree();
			}

			showPopup(`Renamed ${successCount} files`, 'info')
			if (failCount !== 0) {
				showPopup(`Failed ${failCount} files`, 'error')
			}
		})
		.catch(error => {
			showPopup(error, 'error');
			console.error(error);
		});
}

function toggleContextMenu(contextMenuButton) {
	const additionalButtons = contextMenuButton.parentNode.querySelector('.additionalButtons');
	additionalButtons.classList.toggle('show');
}

function shareExternally(imagePath) {
	navigator.share({
		url: imagePath
	});
}

document.addEventListener('click', event => {
	const playerLink = event.target.closest('.androidPlayerIntent');
	if (!playerLink || !/Android/i.test(navigator.userAgent)) return;

	event.preventDefault();
	const mediaPath = decodeURIComponent(playerLink.dataset.mediaPath).replace(/\\/g, '/');
	const mediaUrl = new URL(`/${mediaPath.replace(/^\/+/, '')}`, window.location.origin);
	const intentPath = `${mediaUrl.host}${mediaUrl.pathname}${mediaUrl.search}`;
	const intentUrl = `intent://${intentPath}#Intent;scheme=${mediaUrl.protocol.slice(0, -1)};type=video/*;package=${playerLink.dataset.playerPackage};end`;
	window.location.href = intentUrl;
});

function updateProgressBar(video) {
	const progressBar = video.parentNode.querySelector('.progressBar');
	const progress = (video.currentTime / video.duration) * 100;
	progressBar.style.width = `${progress}%`;
}