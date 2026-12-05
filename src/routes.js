// routes.js
const PATH = require('path');
const FS = require('fs');
const PWD = process.cwd();
const ffmpeg = require('fluent-ffmpeg');

const {
	readImageFiles,
	initializeImagesMetadata,
	getImagesMetadata,
	sortByPath,
	sortByName,
	sortBySize,
	sortByModifiedTime,
	sortByDimensions,
	renameKey,
	shuffle,
	moveRenameFiles,
	undoLastFileOperation
} = require('./fileUtils');

const {
	ROOT_IMAGE_PATH,
	VIDEO_EXTENSIONS
} = require('./constants');

const {
	initializeMetadataTable,
	loadMetadataMapFromDB,
	pruneDB
} = require('./dbUtils');
const { log } = require('console');

const SEARCH_RESULTS_BATCH_SIZE = 100;

module.exports = function (router, IMAGE_PATHS, METADATA_MAP, SEARCH_RESULTS, FOLDER_PATHS) {
	
	const getVideoPaths = () => IMAGE_PATHS.filter(imagePath =>
		VIDEO_EXTENSIONS.includes(PATH.extname(imagePath).toLowerCase())
	);
	const normalizeMediaPath = mediaPath => mediaPath.replace(/\\/g, '/').replace(/\/+/g, '/');
	const getVideoFilterMatcher = filterText => {
		const filter = filterText.trim();
		if (filter.startsWith('??')) {
			const pattern = new RegExp(filter.slice(2), 'i');
			return videoPath => pattern.test(normalizeMediaPath(videoPath));
		}

		if (!filter.includes('&&') && !filter.includes('||') && !filter.includes('!!')) {
			const normalizedFilter = filter.toLowerCase();
			return videoPath => normalizeMediaPath(videoPath).toLowerCase().includes(normalizedFilter);
		}

		const andTerms = [];
		const orTerms = [];
		const notTerms = [];
		let operator = '&&';
		filter.split(/(&&|\|\||!!)/).forEach(token => {
			if (token === '&&' || token === '||' || token === '!!') {
				operator = token;
				return;
			}

			const term = token.trim().toLowerCase();
			if (!term) return;
			if (operator === '||') orTerms.push(term);
			else if (operator === '!!') notTerms.push(term);
			else andTerms.push(term);
		});

		return videoPath => {
			const normalizedPath = normalizeMediaPath(videoPath).toLowerCase();
			const matchesAnd = andTerms.length > 0 && andTerms.every(term => normalizedPath.includes(term));
			const matchesOr = orTerms.some(term => normalizedPath.includes(term));
			const matchesAnyPositiveTerm = andTerms.length === 0 && orTerms.length === 0
				|| matchesAnd || matchesOr;
			return matchesAnyPositiveTerm && !notTerms.some(term => normalizedPath.includes(term));
		};
	};
	const getMatchingVideoPaths = filterMatcher => getVideoPaths().filter(filterMatcher);
	const getRandomVideoPath = (matchingVideoPaths, excludePath) => {
		if (matchingVideoPaths.length === 0) return null;
		const normalizedExcludePath = excludePath ? normalizeMediaPath(excludePath) : null;
		const withoutExcludedPath = matchingVideoPaths.filter(videoPath =>
			normalizeMediaPath(videoPath) !== normalizedExcludePath
		);
		const candidates = withoutExcludedPath.length > 0 ? withoutExcludedPath : matchingVideoPaths;
		return candidates[Math.floor(Math.random() * candidates.length)];
	};
	const getVideoDetails = (videoPath, matchingVideoPaths) => ({
		playlistPosition: matchingVideoPaths.findIndex(path => normalizeMediaPath(path) === normalizeMediaPath(videoPath)) + 1,
		playlistSize: matchingVideoPaths.length,
		fileSize: METADATA_MAP.get(videoPath)?.sizeReadable || ''
	});
	const toMediaUrl = mediaPath => normalizeMediaPath(mediaPath).split('/').map(encodeURIComponent).join('/');

	router.get('/vid', (req, res) => {
		const filterText = typeof req.query.filter === 'string' ? req.query.filter : '';
		let filterMatcher;
		try {
			filterMatcher = getVideoFilterMatcher(filterText);
		} catch (error) {
			return res.status(400).send('Invalid search term (unable to parse as regex)');
		}
		const matchingVideoPaths = getMatchingVideoPaths(filterMatcher);
		const videoPath = getRandomVideoPath(matchingVideoPaths, null);
		if (!videoPath) return res.status(404).send('No videos found');
		res.render('video-player', {
			videoPath: toMediaUrl(videoPath),
			filterText,
			...getVideoDetails(videoPath, matchingVideoPaths)
		});
	});

	router.get('/vid/random', (req, res) => {
		const excludePath = req.query.exclude
			? req.query.exclude
			: null;
		const filterText = typeof req.query.filter === 'string' ? req.query.filter : '';
		let filterMatcher;
		try {
			filterMatcher = getVideoFilterMatcher(filterText);
		} catch (error) {
			return res.status(400).json({ message: 'Invalid search term (unable to parse as regex)' });
		}
		const matchingVideoPaths = getMatchingVideoPaths(filterMatcher);
		const direction = Number(req.query.direction);
		let videoPath;
		if (direction === -1 || direction === 1) {
			const currentPath = normalizeMediaPath(req.query.current || '');
			const currentIndex = matchingVideoPaths.findIndex(path => normalizeMediaPath(path) === currentPath);
			const nextIndex = currentIndex < 0
				? (direction === 1 ? 0 : matchingVideoPaths.length - 1)
				: (currentIndex + direction + matchingVideoPaths.length) % matchingVideoPaths.length;
			videoPath = matchingVideoPaths[nextIndex] || null;
		} else {
			videoPath = getRandomVideoPath(matchingVideoPaths, excludePath);
		}
		if (!videoPath) return res.status(404).json({ message: 'No videos found' });
		res.json({ videoPath: toMediaUrl(videoPath), ...getVideoDetails(videoPath, matchingVideoPaths) });
	});

	// Define a route to handle requests for the home page
	router.get('/', (req, res) => {
		res.redirect('/search?searchText=.&view=tiles&sortBy=shuffle');
	})

	router.get('/refreshDB', (req, res) => {
		(async () => {
			try {
				const metadataSizeBefore = METADATA_MAP.size;

				// THIS BLOCK IS SAME FROM INDEX.JS
				const startTimeTotal = Date.now();
				let startTime = Date.now();
				await initializeMetadataTable();
				await loadMetadataMapFromDB(METADATA_MAP);
				console.log(`Loaded metadata from DB in ${(Date.now() - startTime) / 1000} seconds.`);
				startTime = Date.now();
				console.log(`Files in map: ${METADATA_MAP.size}`);
				console.log('Reading files from disk...');
				const discoveredImagePaths = [];
				await readImageFiles(discoveredImagePaths, ROOT_IMAGE_PATH, FOLDER_PATHS);
				sortByPath(discoveredImagePaths);
				console.log(`Read ${discoveredImagePaths.length} files in ${(Date.now() - startTime) / 1000} seconds.`);
				startTime = Date.now();
				console.log("Initializing Image Metadata (reading metadata from disk for files missing in DB)");
				console.log(`Files in map before initialization: ${METADATA_MAP.size}`);
				console.log(`Loading metadata...`);
				await initializeImagesMetadata(discoveredImagePaths, METADATA_MAP, IMAGE_PATHS);
				IMAGE_PATHS.length = 0;
				for (const imagePath of discoveredImagePaths) {
					IMAGE_PATHS.push(imagePath);
				}
				console.log(`Files in map after initialization: ${METADATA_MAP.size}`);
				console.log(`Loaded metadata in ${(Date.now() - startTime) / 1000} seconds.`);
				console.log(`Total time: ${(Date.now() - startTimeTotal) / 1000} seconds.`);
				// Till here

				const metadataSizeAfter = METADATA_MAP.size;

				res.status(200).send(`Refreshed database; refreshed in ${(Date.now() - startTimeTotal) / 1000} seconds; New Files added: ${metadataSizeAfter - metadataSizeBefore}`);
			} catch (err) {
				console.error('Error initializing metadata table', err);
				res.status(500).send('Error refreshing database');
			}
		})();
	});

	router.get('/pruneDB', (req, res) => {
		let startTime = Date.now();
		pruneDB(IMAGE_PATHS).then((entriesPruned) => {
			console.log(`Pruned ${entriesPruned} stale entries from the database`);
			res.status(200).send(`Pruned ${entriesPruned} stale entries from the database; pruned in ${(Date.now() - startTime) / 1000} seconds`);
		}).catch((err) => {
			console.error('Error pruning metadata table', err);
			res.status(500).send('Error pruning database'); // send an error response to the client
		});
	});

	router.get('/singleView', (req, res) => {
		let requestedIndex = req.query.index;
		let imageBackLink = req.query.imageBackLink;

		let randomIndex;
		let imagePath;

		if (requestedIndex) {
			console.log("requestedIndex: " + requestedIndex);
			randomIndex = requestedIndex;
			imagePath = IMAGE_PATHS[randomIndex];
		} else if (imageBackLink) {
			console.log("imageBackLink: " + imageBackLink);
			imagePath = imageBackLink;
		} else {
			// Select a random image from the array of image paths
			randomIndex = Math.floor(Math.random() * IMAGE_PATHS.length);
			imagePath = IMAGE_PATHS[randomIndex];
		}

		const imageName = PATH.basename(imagePath);
		const directoryPath = PATH.dirname(imagePath);

		// Create an object to store the data
		const data = {
			imagePath: imagePath,
			imageName: imageName,
			directoryPath: directoryPath,
			index: randomIndex
		};

		// Detect screen orientation and render the appropriate page
		const isPortrait = req.header('User-Agent').includes('Mobile');

		if (isPortrait) {
			res.render('portrait-index', data);
		} else {
			res.render('landscape-index', data);
		}
	});

	// Define a route to handle requests for a random image
	router.get('/random-image', (req, res) => {
		const randomIndex = Math.floor(Math.random() * IMAGE_PATHS.length);
		const randomImagePath = IMAGE_PATHS[randomIndex];

		const filename = PATH.basename(randomImagePath);
		const directoryPath = PATH.dirname(randomImagePath);
		const extension = PATH.extname(randomImagePath).toLowerCase();
		let filetype = 'image';

		if (VIDEO_EXTENSIONS.includes(extension)) {
			filetype = 'video'
		}

		// console.log("extension: " + extension);
		// console.log("filetype: " + filetype);

		const responseData = {
			randomImagePath: randomImagePath,
			filename: filename,
			directoryPath: directoryPath,
			extension: extension,
			filetype: filetype,
			index: randomIndex
		};

		console.log("randomImagePath: " + randomImagePath);
		res.send(responseData);
	});

	// Define a route to handle requests for the next image
	router.get('/next', (req, res) => {
		// client should remove 'origin' from the image url ie "http://localhost:3000"
		const currentImagePath = decodeURIComponent(req.query.currentImagePath
			.replace(/\//g, '\\'));
		const fromResults = req.query.fromResults;
		const searchText = req.query.searchText;
		let sortBy = req.query.sortBy;
		let sortAsc;
		if (req.query.sortAsc === 'true') {
			sortAsc = true;
		} else {
			sortAsc = false;
		}
		const searchKey = searchText + ':::' + sortBy + ':::' + sortAsc;

		let imageList;
		if (fromResults && fromResults === 'true') {
			if (SEARCH_RESULTS.has(searchKey)) {
				imageList = SEARCH_RESULTS.get(searchKey);
			} else {
				console.error('searchKey not found in SEARCH_RESULTS');
				return res.status(404).json({
					message: 'This has not been searched before'
				});
			}
		} else {
			imageList = IMAGE_PATHS;
		}

		// console.log("currentImagePath:" + currentImagePath);
		const currentIndex = imageList.indexOf(currentImagePath);
		// console.log('currentIndex: ' + currentIndex);

		let nextIndex = (currentIndex + 1) % imageList.length;
		if (req.query.skipVideos === 'true') {
			let checked = 0;
			while (checked < imageList.length && VIDEO_EXTENSIONS.includes(PATH.extname(imageList[nextIndex]).toLowerCase())) {
				nextIndex = (nextIndex + 1) % imageList.length;
				checked++;
			}
			if (checked === imageList.length) return res.status(404).json({ message: 'No images in traversal list' });
		}
		const nextImagePath = imageList[nextIndex];

		const filename = PATH.basename(nextImagePath);
		const directoryPath = PATH.dirname(nextImagePath);
		const extension = PATH.extname(nextImagePath).toLowerCase();
		let filetype = 'image';

		if (VIDEO_EXTENSIONS.includes(extension)) {
			filetype = 'video'
		}

		const responseData = {
			nextImagePath: encodeURIComponent(nextImagePath),
			filename: filename,
			directoryPath: directoryPath,
			extension: extension,
			filetype: filetype,
			index: nextIndex
		};

		res.send(responseData);
	});

	// Define a route to handle requests for the previous image
	router.get('/previous', (req, res) => {
		// client should remove 'origin' from the image url ie "http://localhost:3000"
		const currentImagePath = decodeURIComponent(req.query.currentImagePath
			.replace(/\//g, '\\'));
		const fromResults = req.query.fromResults;
		const searchText = req.query.searchText;
		let sortBy = req.query.sortBy;
		let sortAsc;
		if (req.query.sortAsc === 'true') {
			sortAsc = true;
		} else {
			sortAsc = false;
		}

		const searchKey = searchText + ':::' + sortBy + ':::' + sortAsc;

		let imageList;
		if (fromResults && fromResults === 'true') {
			if (SEARCH_RESULTS.has(searchKey)) {
				imageList = SEARCH_RESULTS.get(searchKey);
			} else {
				console.error('searchKey not found in SEARCH_RESULTS');
				return res.status(404).json({
					message: 'This has not been searched before'
				});
			}
		} else {
			imageList = IMAGE_PATHS;
		}

		const currentIndex = imageList.indexOf(currentImagePath);
		let previousIndex = (currentIndex - 1 + imageList.length) % imageList.length;
		if (req.query.skipVideos === 'true') {
			let checked = 0;
			while (checked < imageList.length && VIDEO_EXTENSIONS.includes(PATH.extname(imageList[previousIndex]).toLowerCase())) {
				previousIndex = (previousIndex - 1 + imageList.length) % imageList.length;
				checked++;
			}
			if (checked === imageList.length) return res.status(404).json({ message: 'No images in traversal list' });
		}
		const previousImagePath = imageList[previousIndex];

		const filename = PATH.basename(previousImagePath);
		const directoryPath = PATH.dirname(previousImagePath);
		const extension = PATH.extname(previousImagePath).toLowerCase();
		let filetype = 'image';

		if (VIDEO_EXTENSIONS.includes(extension)) {
			filetype = 'video'
		}

		const responseData = {
			previousImagePath: encodeURIComponent(previousImagePath),
			filename: filename,
			directoryPath: directoryPath,
			extension: extension,
			filetype: filetype,
			index: previousIndex
		};

		res.send(responseData);
	});

	router.post('/undoLastOperation', (req, res) => {
		const undoOutput = undoLastFileOperation(IMAGE_PATHS, METADATA_MAP);
		return res.status(200).json({
			newImagesData: Object.fromEntries(undoOutput.newImagesData),
			successCount: undoOutput.successCount,
			failCount: undoOutput.failCount,
			hasUndo: undoOutput.hasUndo
		});
	});

	router.post('/moveRenameFiles', (req, res) => {
		// converting object to a map
		const operation = req.body.operation;
		const currentFilePaths = new Map(Object.entries(req.body.currentFilePaths));
		const argument1 = req.body.argument1;
		const argument2 = req.body.argument2 || null;

		// Array to store the results for renaming files
		if (operation === 'moveFiles') {
			if (FOLDER_PATHS.includes(argument1)) {
				FOLDER_PATHS.splice(FOLDER_PATHS.indexOf(argument1), 1);
			}
			FOLDER_PATHS.unshift(argument1);
		}

		const fileOperationOutput = moveRenameFiles(IMAGE_PATHS, METADATA_MAP, FOLDER_PATHS,
			operation, currentFilePaths, argument1, argument2);

		const newImagesData = fileOperationOutput.newImagesData;
		const successCount = fileOperationOutput.successCount;
		const failCount = fileOperationOutput.failCount;
		const newFoldersCreated = fileOperationOutput.newFoldersCreated;

		return res.status(200).json({
			// have to convert map to an Object so it can be serialized into a JSON
			newImagesData: Object.fromEntries(newImagesData),
			successCount: successCount,
			failCount: failCount,
			newFoldersCreated: newFoldersCreated
		});
	});

	router.get('/search', async (req, res) => {
		const searchText = req.query.searchText;
		if (!searchText) {
			return res.status(400).send('Invalid search term');
		}

		let matchingImagePaths = [];
		let imageList = IMAGE_PATHS;
		let spaMode = req.query.spaMode;
		let view = req.query.view;
		let sortBy = req.query.sortBy;
		if (!sortBy) {
			sortBy = 'shuffle';
		}
		let sortAsc;
		if (req.query.sortAsc === 'true') {
			sortAsc = true;
		} else if (req.query.sortAsc === 'false') {
			sortAsc = false;
		} else {
			sortAsc = true;
		}

		if (!view) {
			view = 'tiles';
		}

		if (searchText.includes('&&')
			|| searchText.includes('||')
			|| searchText.includes('??')
			|| searchText.includes('!!')) {

			console.log('Wildcard search started');

			let splitIndexes = [];

			let splitIndex = searchText.indexOf('&&');
			while (splitIndex !== -1) {
				splitIndexes.push(splitIndex);
				splitIndex = searchText.indexOf('&&', splitIndex + 1);
			}
			splitIndex = searchText.indexOf('||');
			while (splitIndex !== -1) {
				splitIndexes.push(splitIndex);
				splitIndex = searchText.indexOf('||', splitIndex + 1);
			}
			splitIndex = searchText.indexOf('!!');
			while (splitIndex !== -1) {
				splitIndexes.push(splitIndex);
				splitIndex = searchText.indexOf('!!', splitIndex + 1);
			}
			splitIndex = searchText.indexOf('??');
			while (splitIndex !== -1) {
				splitIndexes.push(splitIndex);
				splitIndex = searchText.indexOf('??', splitIndex + 1);
			}

			splitIndexes = splitIndexes.sort((a, b) => a - b); // sort numerically
			// console.log("splitIndexes: " + splitIndexes);

			let searchTokens = [];
			let lastIndex = 0;
			for (let i = 0; i < splitIndexes.length; i++) {
				searchTokens.push(searchText.substr(lastIndex, splitIndexes[i] - lastIndex));
				lastIndex = splitIndexes[i];
			}
			searchTokens.push(searchText.substr(lastIndex));
			// console.log("searchTokens: " + searchTokens); // apple pie ,|| banana ,&& orange ,!! peach ,&& cherry

			let andTokens = [];
			let orTokens = [];
			let notTokens = [];
			let regexTokens = [];

			searchTokens.forEach(searchToken => {
				if (searchToken.startsWith('&&')) {
					andTokens.push(searchToken.replace('&&', '').trim());
				} else if (searchToken.startsWith('||')) {
					orTokens.push(searchToken.replace('||', '').trim());
				} else if (searchToken.startsWith('!!')) {
					notTokens.push(searchToken.replace('!!', '').trim());
				} else if (searchToken.startsWith('??')) {
					regexTokens.push(searchToken.slice(2).trim());
				} else {
					andTokens.push(searchToken.trim());
				}
			});

			// console.log("Processing Regex tokens");
			// console.log(`regexTokens: ${regexTokens}`);
			regexTokens.forEach(regexToken => {
				let pattern;
				try {
					pattern = new RegExp(regexToken, "i");
					// console.log(`pattern: ${pattern}`);
				} catch (error) {
					return res.status(400).send('Invalid search term (unable to parse as regex)');
				}
				let regexMatchingImages = imageList.filter(imagePath => pattern.test(imagePath));
				matchingImagePaths = matchingImagePaths.concat(regexMatchingImages);
			})

			if (andTokens.length !== 0) {
				// console.log("Processing AND tokens");
				// search all images if matchingImagePaths is empty i.e. regex returned nothing or no regex search
				if (matchingImagePaths.length === 0) {
					imageList.forEach(imagePath => {
						let containsAll = andTokens.every(andToken => imagePath.toLowerCase().includes(andToken.toLowerCase()));
						if (containsAll) {
							matchingImagePaths.push(imagePath);
						}
					});
				} else {
					// apply the and filter to matchingImagePaths
					for (let i = matchingImagePaths.length - 1; i >= 0; i--) {
						let matchingPath = matchingImagePaths[i];
						let containsAll = andTokens.every(andToken => matchingPath.toLowerCase().includes(andToken.toLowerCase()));
						if (!containsAll) {
							// remove imagePath from matchingImagePaths if it doesn't contain all andTokens
							matchingImagePaths.splice(i, 1);
						}
					}
				}
			}

			if (orTokens.length !== 0) {
				// console.log("Processing OR tokens");
				imageList.forEach(imagePath => {
					let containsSome = orTokens.some(orToken => imagePath.toLowerCase().includes(orToken.toLowerCase()));
					if (containsSome) {
						matchingImagePaths.push(imagePath);
					}
				});
			}

			// if matchingImagePaths is still empty then add all images from imageList
			if (!matchingImagePaths) {
				matchingImagePaths = matchingImagePaths.concat(imageList);
			}

			if (notTokens.length !== 0) {
				// console.log("Processing NOT tokens");
				for (let i = matchingImagePaths.length - 1; i >= 0; i--) {
					let matchingPath = matchingImagePaths[i];
					let containsAny = notTokens.some(notToken => matchingPath.toLowerCase().includes(notToken.toLowerCase()));
					if (containsAny) {
						matchingImagePaths.splice(i, 1);
					}
				}
			}

		} else if (searchText.startsWith('??')) {
			// console.log('regex search started');
			let pattern
			try {
				pattern = new RegExp(searchText.slice(2), "i") // remove the leading forward slashes
			} catch (error) {
				return res.status(400).send('Invalid search term (unable to parse as regex)');
			}
			// console.log("pattern: " + pattern);
			let regex = new RegExp(pattern, 'i'); // create a case-insensitive regular expression
			matchingImagePaths = imageList.filter((imagePath) => regex.test(imagePath));
		} else if (searchText.endsWith('\\')) {
			// console.log('show directory in non recursive mode');
			let pattern = new RegExp(searchText.replaceAll('\\', '\\\\') + '[^\\\\]*$', "i")
			// console.log("pattern: " + pattern);
			let regex = new RegExp(pattern, 'i');
			matchingImagePaths = imageList.filter((imagePath) => regex.test(imagePath));
		} else if (searchText.endsWith('>')) {
			// return all images starting from this image
			const startIndex = imageList.findIndex((imagePath) =>
				imagePath.toLowerCase().includes(searchText.toLowerCase().slice(0, -1)));
			if (startIndex !== -1) {
				matchingImagePaths = imageList.slice(startIndex);
			} else {
				console.log("Image not found: " + searchText);
			}
			sortBy = "path";
			sortAsc = true;
		} else {
			matchingImagePaths = imageList.filter((imagePath) =>
				imagePath.toLowerCase().includes(searchText.toLowerCase().trim()));
		}

		// SORTS
		if (sortBy === "shuffle") {
			shuffle(matchingImagePaths);
		} else if (sortBy === "path") {
			matchingImagePaths = sortByPath(matchingImagePaths, sortAsc);
		} else if (sortBy === "name") {
			matchingImagePaths = sortByName(matchingImagePaths, METADATA_MAP, sortAsc);
		} else if (sortBy === "size") {
			matchingImagePaths = sortBySize(matchingImagePaths, METADATA_MAP, sortAsc);
		} else if (sortBy === "modifiedTime") {
			matchingImagePaths = sortByModifiedTime(matchingImagePaths, METADATA_MAP, sortAsc);
		} else if (sortBy === "dimensions") {
			matchingImagePaths = sortByDimensions(matchingImagePaths, METADATA_MAP, sortAsc);
		}

		// adding results to Search results map to search faster next time
		// and also preserve the imagelist when lazy loading shuffled results
		const searchKey = searchText + ':::' + sortBy + ':::' + sortAsc;
		// console.log("searchKey: " + searchKey);
		SEARCH_RESULTS.set(searchKey, matchingImagePaths);

		const totalResultCount = matchingImagePaths.length;
		const page = req.query.page || 1;
		const perPage = SEARCH_RESULTS_BATCH_SIZE;
		const startIndex = (page - 1) * perPage;
		const endIndex = startIndex + perPage;

		const pageImagePaths = matchingImagePaths.slice(startIndex, endIndex);
		// const pageImageIndexes = matchingImageIndexes.slice(startIndex, endIndex);

		// console.log('getting image metadata');
		let images;
		try {
			images = await getImagesMetadata(pageImagePaths, METADATA_MAP);
			// console.log(images);
		} catch (error) {
			console.error(`Error in getImagesMetadata: ${error}`);
		}

		const totalPages = Math.ceil(matchingImagePaths.length / perPage);

		// console.log('rendering search results');
		const multiplier = 1;

		if (spaMode) {
			res.render('results', {
				totalResultCount,
				images,
				page,
				totalPages,
				view,
				multiplier,
				SEARCH_RESULTS_BATCH_SIZE
			});
		} else {
			res.render('home', {
				searchText,
				totalResultCount,
				images,
				// matchingImageIndexes: pageImageIndexes,
				page,
				totalPages,
				sortBy: sortBy,
				sortAsc: sortAsc,
				view,
				multiplier,
				SEARCH_RESULTS_BATCH_SIZE
			});
		}
	});

	router.get('/getNextResults', async (req, res) => {
		const searchText = req.query.searchText;
		const multiplier = req.query.multiplier;
		let sortBy = req.query.sortBy;
		if (!sortBy) {
			sortBy = 'shuffle';
		}
		let sortAsc;
		if (req.query.sortAsc === 'true') {
			sortAsc = true;
		} else if (req.query.sortAsc === 'false') {
			sortAsc = false;
		} else {
			sortAsc = true;
		}

		const searchKey = searchText + ':::' + sortBy + ':::' + sortAsc;

		let matchingImagePaths;
		if (SEARCH_RESULTS.has(searchKey)) {
			matchingImagePaths = SEARCH_RESULTS.get(searchKey);
		} else {
			// console.error('searchKey not found in SEARCH_RESULTS' + searchKey);
			return res.status(404).json({
				message: 'searchKey not found in SEARCH_RESULTS'
			});
		}

		const totalResultCount = matchingImagePaths.length;
		if (totalResultCount <= SEARCH_RESULTS_BATCH_SIZE) {
			return res.status(404).json({
				message: 'No more results'
			});
		}

		const page = req.query.page || 1;
		const perPage = SEARCH_RESULTS_BATCH_SIZE;
		const startIndex = (page - 1) * perPage;
		const endIndex = startIndex + perPage;
		const pageImagePaths = matchingImagePaths.slice(startIndex, endIndex);

		// console.log('getting image metadata');
		let images;
		try {
			images = await getImagesMetadata(pageImagePaths, METADATA_MAP);
		} catch (error) {
			console.error(`Error testing getImagesMetadata: ${error}`);
		}

		const totalPages = Math.ceil(matchingImagePaths.length / perPage);
		const view = req.query.view;

		res.render('results', {
			totalResultCount,
			images,
			page,
			totalPages,
			view,
			multiplier,
			SEARCH_RESULTS_BATCH_SIZE
		});
	})

	router.get('/thumbnail', (req, res) => {
		const relativeVideoFilePath = decodeURIComponent(req.query.videoPath);
		// console.log("relativeVideoFilePath: " + relativeVideoFilePath);
		const absoluteVideoFilePath = PATH.join(PWD, "public", relativeVideoFilePath);
		// console.log("absoluteVideoFilePath: " + absoluteVideoFilePath);


		if (!absoluteVideoFilePath) {
			return res.status(400).send('Missing videoPath query parameter');
		}

		// Sanitize filename to avoid file system issues
		const sanitizedFileName = relativeVideoFilePath.replace(/[/\\?%*:|"<>\.]/g, '_') + '.jpg';
		// console.log("sanitizedFileName: " + sanitizedFileName);
		const thumbFolder = PATH.join(PWD, '/public/thumbs');
		const relativeThumbFilePath = PATH.join('/thumbs', sanitizedFileName);
		const absoluteThumbFilePath = PATH.join(thumbFolder, sanitizedFileName);
		// console.log("outputFilePath: " + relativeThumbFilePath);


		// Check if thumbnail already exists
		if (FS.existsSync(relativeThumbFilePath)) {
			// console.log('Thumbnail already exists' + relativeThumbFilePath);
			return res.sendFile(absoluteThumbFilePath);
		}

		// Retrieve video duration and generate thumbnail
		ffmpeg.ffprobe(absoluteVideoFilePath, (err, metadata) => {
			if (err) {
				console.error('Error retrieving video metadata:', err);
				return res.status(500).send('Error retrieving video metadata');
			}

			const videoDuration = metadata.format.duration;
			const timestamp = videoDuration * 0.1; // 10% of video length
			const formattedTimestamp = `00:00:${timestamp.toFixed(3)}`; // Format timestamp to HH:MM:SS.sss

			ffmpeg(absoluteVideoFilePath)
				.screenshots({
					count: 1,
					timestamps: [formattedTimestamp],
					filename: sanitizedFileName,
					folder: thumbFolder
				})
				.on('end', () => {
					res.sendFile(absoluteThumbFilePath);
					res.status(200);
				})
				.on('error', (err) => {
					console.error('Error generating thumbnail:', err);
					res.status(500).send('Error generating thumbnail');
				});
		});
	});

	router.get('/getFileDetails', async (req, res) => {
		const relativeFilePath = decodeURIComponent(req.query.relativeFilePath);
		// console.log("relativeFilePath: " + relativeFilePath);

		let imagePath, imageName, folderName, imageResolution, imageSizeReadable;

		if (relativeFilePath) {
			imagePath = relativeFilePath;
			imageName = METADATA_MAP.get(imagePath)?.baseName;
			folderName = METADATA_MAP.get(imagePath)?.directory;
			imageResolution = METADATA_MAP.get(imagePath)?.resolution;
			imageSizeReadable = METADATA_MAP.get(imagePath)?.sizeReadable;
		}

		res.render('image-details', {
			imagePath,
			imageLinkEscaped: encodeURIComponent(imagePath),
			imageName,
			folderName,
			imageResolution,
			imageSizeReadable
		});
	});

	router.get('/folderPaths', async (req, res) => {
		const folderHint = req.query.folderHint;
		// only return the folderPaths containing the hint string
		let suggestedFolders;
		// break the hint at spaces and then find folder paths containing all the parts
		if (folderHint) {
			const folderHintParts = folderHint.split(' ');
			suggestedFolders = FOLDER_PATHS.filter(folder => folderHintParts.every(part => folder.toLowerCase().includes(part.toLowerCase())));
		} else {
			suggestedFolders = FOLDER_PATHS;
		}

		// remove duplicates
		suggestedFolders = [...new Set(suggestedFolders)];

		res.json(suggestedFolders);
	})

	router.get('/config', async (req, res) => {
		res.render('config');
	})

};