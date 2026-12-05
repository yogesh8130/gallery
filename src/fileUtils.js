const PATH = require('path');
const FS = require('fs');
const { Worker } = require('worker_threads');
const ffmpeg = require('fluent-ffmpeg');
const PWD = process.cwd();
const { insertMetadataToDB, insertMetadataBatchToDB } = require('./dbUtils');
const pug = require('pug');

const compileImageDetailsTemplate = pug.compileFile('views/image-details.pug');

const {
	VIDEO_EXTENSIONS,
	IMAGE_EXTENSIONS,
	ALLOWED_EXTENSIONS,
	RENAME_LOG_FILE
} = require('./constants');

const undoHistory = [];

const readImageFiles = async (IMAGE_PATHS, ROOT_IMAGE_PATH, FOLDER_PATHS, depth = 0, maxDepth = 20) => {
	let files;
	try {
		files = await FS.promises.readdir(ROOT_IMAGE_PATH);
	} catch (error) {
		console.error(`Error reading directory '${ROOT_IMAGE_PATH}': ${error.message}`);
		return;
	}
	const subDirectories = [];

	await Promise.all(
		files.map(async (file) => {
			const fullPath = PATH.join(ROOT_IMAGE_PATH, file);
			try {
				const stat = await FS.promises.stat(fullPath);
				if (stat.isDirectory()) {
					if (depth < maxDepth) {
						trimmedFolderPath = fullPath.replace(/^public\\images\\/, '');
						if (!FOLDER_PATHS.includes(trimmedFolderPath))
							FOLDER_PATHS.push(trimmedFolderPath);
						subDirectories.push(fullPath);
					}
				} else {
					const ext = PATH.extname(fullPath).toLowerCase();
					if (ALLOWED_EXTENSIONS.includes(ext) && !fullPath.includes("###deleted") && !fullPath.includes(".unwanted")) {
						IMAGE_PATHS.push(fullPath.replace(/^public/, ''));
					}
				}
			} catch (error) {
				console.error(`Error processing path: ${fullPath}: ${error.message}`);
			}
		})
	);

	await Promise.all(
		subDirectories.map(async (subDirectory) => {
			await readImageFiles(IMAGE_PATHS, subDirectory, FOLDER_PATHS, depth + 1, maxDepth);
		})
	);
};

function shuffle(array) {
	let currentIndex = array.length, randomIndex;

	// While there remain elements to shuffle.
	while (currentIndex != 0) {

		// Pick a remaining element.
		randomIndex = Math.floor(Math.random() * currentIndex);
		currentIndex--;

		// And swap it with the current element.
		[array[currentIndex], array[randomIndex]] = [
			array[randomIndex], array[currentIndex]];
	}

	return array;
}





function getImageMetadata(imagePath, metadataMap) {
	imageObject = metadataMap.get(imagePath);
	return ({
		imagePath,
		baseName: imageObject.baseName,
		directory: imageObject.directory,
		width: imageObject.width,
		height: imageObject.height,
		resolution: imageObject.resolution,
		sizeBytes: imageObject.sizeBytes,
		sizeReadable: imageObject.sizeReadable,
		mime: imageObject.mime,
		type: imageObject.type,
		modifiedTime: imageObject.modifiedTime
	});
}

async function getImagesMetadata(imagePaths, metadataMap) {
	try {
		// takes an array of image/video paths and returns array of image objects by calling getImageMetadata for each file
		const promises = imagePaths.map(imagePath => getImageMetadata(imagePath, metadataMap));
		return Promise.all(promises);
	} catch (error) {
		console.error(`Error getting metadata: ${error}`);
	}
}

async function initializeImagesMetadata(imagePaths, metadataMap, availableImagePaths = null, batchSize = 100) {
	const pathsToProcess = imagePaths.slice();
	const availablePathSet = availableImagePaths ? new Set(availableImagePaths) : null;
	const validPathSet = new Set();
	const pendingPaths = [];
	for (const imagePath of pathsToProcess) {
		if (metadataMap.has(imagePath)) {
			validPathSet.add(imagePath);
			if (availablePathSet && !availablePathSet.has(imagePath)) {
				availableImagePaths.push(imagePath);
				availablePathSet.add(imagePath);
			}
		} else {
			pendingPaths.push(imagePath);
		}
	}

	let completedCount = 0;
	if (pendingPaths.length) {
		const workerCount = 6;
		const ffprobePath = await new Promise(resolve => {
			ffmpeg()._getFfprobePath((error, executablePath) => {
				resolve(error ? null : executablePath || null);
			});
		});
		if (ffprobePath) {
			ffmpeg.setFfprobePath(ffprobePath);
		}
		const workers = Array.from({ length: workerCount }, () =>
			new Worker(PATH.join(__dirname, 'metadataWorker.js'), {
				workerData: { ffprobePath }
			})
		);

		await new Promise((resolve, reject) => {
			let nextIndex = 0;
			let activeCount = 0;
			let settled = false;
			let flushingBatch = false;
			const completedRecords = [];

			const publishRecords = records => {
				for (const record of records) {
					metadataMap.set(record.imagePath, record.metadata);
					validPathSet.add(record.imagePath);
					if (availablePathSet && !availablePathSet.has(record.imagePath)) {
						availableImagePaths.push(record.imagePath);
						availablePathSet.add(record.imagePath);
					}
				}
			};

			const stopWorkers = async () => {
				await Promise.all(workers.map(worker => worker.terminate()));
			};
			const fail = error => {
				if (settled) return;
				settled = true;
				stopWorkers().finally(() => reject(error));
			};
			const maybeFinish = () => {
				if (settled || completedCount !== pendingPaths.length || activeCount > 0 || flushingBatch || completedRecords.length > 0) return;
				settled = true;
				stopWorkers().then(resolve, reject);
			};
			const flushCompletedRecords = async () => {
				if (flushingBatch || completedRecords.length === 0) return;
				flushingBatch = true;
				try {
					while (completedRecords.length >= batchSize
						|| (completedCount === pendingPaths.length && completedRecords.length > 0)) {
						const batch = completedRecords.splice(0, batchSize);
						try {
							await insertMetadataBatchToDB(batch);
							publishRecords(batch);
						} catch (error) {
							console.error(`Error inserting metadata batch into DB: ${error.message}`);
						}
					}
				} finally {
					flushingBatch = false;
					if (completedRecords.length >= batchSize
						|| (completedCount === pendingPaths.length && completedRecords.length > 0)) {
						void flushCompletedRecords();
					} else {
						maybeFinish();
					}
				}
			};
			const finishIfIdle = () => {
				if (settled || nextIndex < pendingPaths.length || activeCount > 0) return;
				void flushCompletedRecords();
				maybeFinish();
			};
			const dispatch = worker => {
				if (settled || nextIndex >= pendingPaths.length) {
					finishIfIdle();
					return;
				}

				const imagePath = pendingPaths[nextIndex];
				const id = nextIndex++;
				activeCount++;
				worker.postMessage({
					id,
					imagePath,
					absolutePath: PATH.join(PWD, 'public', imagePath),
					extension: PATH.extname(imagePath)
				});
			};

			for (const worker of workers) {
				worker.on('message', result => {
					const imagePath = pendingPaths[result.id];
					if (result.ok) {
						completedRecords.push({ imagePath, metadata: result.metadata });
					} else {
						console.error(`Error initializing metadata for ${imagePath}: ${result.error}`);
					}
					activeCount--;
					completedCount++;
					if (completedCount % batchSize === 0 || completedCount === pendingPaths.length) {
						console.log(`Processed metadata for ${completedCount} of ${pendingPaths.length} new files.`);
					}
					dispatch(worker);
					if (completedRecords.length >= batchSize || completedCount === pendingPaths.length) {
						void flushCompletedRecords();
					}
					finishIfIdle();
				});
				worker.once('error', fail);
				worker.once('exit', code => {
					if (!settled && code !== 0) fail(new Error(`Metadata worker exited with code ${code}`));
				});
				dispatch(worker);
			}
		});
	}

	const validImagePaths = pathsToProcess.filter(imagePath => validPathSet.has(imagePath));
	imagePaths.length = 0;
	for (const imagePath of validImagePaths) {
		imagePaths.push(imagePath);
	}
	return validImagePaths.length;
}

function sortByPath(paths, ascending = true) {
	const re = /(\d+|\D+)/g;

	function naturalCompare(a, b) {
		const aParts = String(a).match(re) || [];
		const bParts = String(b).match(re) || [];

		for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
			const ap = aParts[i] || "";
			const bp = bParts[i] || "";

			if (ap !== bp) {
				const aNum = /^\d+$/.test(ap);
				const bNum = /^\d+$/.test(bp);

				if (aNum && bNum) {
					return parseInt(ap, 10) - parseInt(bp, 10);
				}
				return ap.localeCompare(bp);
			}
		}
		return 0;
	}

	return paths.sort((a, b) => {
		const aSeg = String(a).replace(/\\/g, "/").split("/").filter(Boolean);
		const bSeg = String(b).replace(/\\/g, "/").split("/").filter(Boolean);

		const maxLen = Math.max(aSeg.length, bSeg.length);

		for (let i = 0; i < maxLen; i++) {
			const as = aSeg[i];
			const bs = bSeg[i];

			// one path ended → shorter path first
			if (as === undefined) return -1 * (ascending ? 1 : -1);
			if (bs === undefined) return 1 * (ascending ? 1 : -1);

			const cmp = naturalCompare(as, bs);
			if (cmp !== 0) return cmp * (ascending ? 1 : -1);
		}

		return 0;
	});
}

function sortByName(imagePaths, metadataMap, ascending = true) {
	// natural sort
	return imagePaths.sort((a, b) => {
		try {
			const re = /(\d+|\D+)/g;
			const aParts = metadataMap.get(a).baseName.match(re);
			const bParts = metadataMap.get(b).baseName.match(re);
			for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
				const aPart = aParts[i] || "";
				const bPart = bParts[i] || "";
				if (aPart !== bPart) {
					const aIsNumber = /^\d+$/.test(aPart);
					const bIsNumber = /^\d+$/.test(bPart);
					if (aIsNumber && bIsNumber) {
						return (parseInt(aPart) - parseInt(bPart)) * (ascending ? 1 : -1);
					} else {
						return aPart.localeCompare(bPart) * (ascending ? 1 : -1);
					}
				}
			}
		} catch (error) {
			// unable to sort
		}
		return 0;
	});
}

function sortBySize(imagePaths, metadataMap, ascending = true) {
	return imagePaths.sort((a, b) => {
		let diff
		try {
			diff = metadataMap.get(a).sizeBytes - metadataMap.get(b).sizeBytes;
		} catch (error) {
			// unable to sort
			diff = 0
		}
		return ascending ? diff : -diff;
	});
}

function sortByModifiedTime(imagePaths, metadataMap, ascending = true) {
	return imagePaths.sort((a, b) => {
		const diff = new Date(metadataMap.get(a)?.modifiedTime) - new Date(metadataMap.get(b)?.modifiedTime);
		return ascending ? diff : -diff;
	});
}

function sortByDimensions(imagePaths, metadataMap, ascending = true) {
	return imagePaths.sort((a, b) => {
		const metadataA = metadataMap.get(a);
		const metadataB = metadataMap.get(b);
		// Compare width
		let diff;
		try {
			diff = metadataA.width - metadataB.width;
			// If width is the same, compare height
			if (diff === 0) {
				diff = metadataA.height - metadataB.height;
			}
		} catch (error) {
			// unable to sort
			diff = 0
		}
		return ascending ? diff : -diff;
	});
}

function renameKey(map, oldKey, newKey) {
	if (map.has(oldKey)) {
		map.set(newKey, map.get(oldKey));
		map.delete(oldKey);
	}
}

function moveRenameFiles(IMAGE_PATHS, METADATA_MAP, FOLDER_PATHS,
	operation, currentFilePaths, argument1, argument2) {

	let successCount = 0;
	let failCount = 0;
	let newImagesData = new Map();
	const undoEntries = [];

	let index = 0;
	let newFoldersCreated = false;

	currentFilePaths.forEach((currentFilePath, imageId) => {

		currentFilePath = PATH.resolve(PATH.join('.', 'public', currentFilePath));
		const currentFilePathObj = PATH.parse(currentFilePath);
		const currentFileDir = currentFilePathObj.dir;
		const currentFileName = currentFilePathObj.name;
		const currentFileExt = currentFilePathObj.ext;
		let newFileName;
		let newFileDir = currentFileDir;
		let newFilePath;
		// For udpating IMAGE_PATHS and METADATA_MAP
		let currentFilePathRelative = currentFilePath.replace(PWD + '\\public', '');
		let newFilePathRelative;
		const previousMetadata = METADATA_MAP.get(currentFilePathRelative);

		// console.log(`operation: ${operation}`);

		switch (operation) {
			case 'delete':
				newFileName = currentFileName + "###deleted";
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case 'rename':
				newFileName = argument1;
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case 'renameBulk':
				newFileName = argument1;
				index++;
				let indexWithPadding = index.toString().padStart(3, '0');
				// index is ALWAYS appended during bulkrename
				newFilePath = PATH.join(currentFileDir, (newFileName + '-' + indexWithPadding + currentFileExt));
				break;
			case 'appendToName':
				const textToAppend = argument1;
				const parts = textToAppend.split(/[;,]/);
				const trimmedParts = parts.map(function (part) {
					return part.trim();
				});
				newFileName = currentFileName;
				trimmedParts.forEach(function (part) {
					if (newFileName.toLocaleLowerCase().indexOf(part.toLowerCase()) === -1) {
						newFileName += " " + part;
					}
				});
				if (newFileName == currentFileName) {
					console.log("Not appending as text is already in current name");
					return;
				}
				// because we dont want to keep incrementing index
				index = 0;
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case 'prependToName':
				const textToPrepend = argument1;
				if (!currentFileName.startsWith(textToPrepend)) {
					newFileName = textToPrepend + ' ' + currentFileName;
				} else {
					console.log("Not prepending as name already starts with the prefix");
					return;
				}
				index = 0;
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case "removeFromName":
				const textToRemove = argument1;
				const removeregex = new RegExp(textToRemove, 'gi'); // case insensitive
				newFileName = currentFileName;
				if (currentFileName.toLowerCase().includes(textToRemove.toLowerCase())) {
					newFileName = currentFileName.replace(removeregex, "").trim();
				} else {
					console.log("Nothing to remove");
					return;
				}
				index = 0;
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case 'replaceInName':
				const textToFind = argument1;
				const textToSubstitute = argument2;
				const replaceregex = new RegExp(textToFind, 'gi'); // case insensitive
				newFileName = currentFileName.replace(replaceregex, textToSubstitute);
				if (newFileName == currentFileName) {
					console.log("Skipping as names are same");
					return;
				}
				index = 0;
				newFilePath = PATH.join(currentFileDir, (newFileName + currentFileExt));
				break;
			case 'moveFiles':
				newFileDir = argument1;
				// removing trailing numbers from the current filename like image-001
				newFileName = currentFileName.replace(/-\d{3}$/, '');
				// if targetFolder starts with '/' then treat it as relative to current folder the file sits init is absolute path, else treat it as absolute path within the root directory "images"
				if (newFileDir.startsWith('\\')) {
					const currentFolderPath = PATH.dirname(currentFilePath);
					newFileDir = PATH.resolve(PATH.join(currentFolderPath, newFileDir));
					newFilePath = PATH.join(newFileDir, (currentFileName + currentFileExt));
				} else {
					newFileDir = PATH.resolve(PATH.join('.', 'public', 'images', newFileDir));
					newFilePath = PATH.join(newFileDir, (currentFileName + currentFileExt));
				}
				break;
			default:
				throw new Error(`Invalid operation: ${operation}`);
		}

		newFilePath = PATH.normalize(newFilePath);

		// checking if folder exists as per the new file name
		try {
			FS.accessSync(PATH.dirname(newFilePath));
		} catch (err) {
			console.log(`new file's directory not found, hence creating directory: ${PATH.dirname(newFilePath)}`);
			try {
				FS.mkdirSync(PATH.dirname(newFilePath), { recursive: true });
				newFoldersCreated = true;
				FOLDER_PATHS.push(PATH.dirname(newFilePath).replace(PWD + '\\public\\images\\', ''));
			} catch (err) {
				console.error(`Error creating directory: ${PATH.dirname(newFilePath)}: ${err.message}`);
				failCount++;
				newImagesData.set(imageId, 'fail');
				// not ending the loop, just returning for current callback function
				// will continue with the next callback function i.e. remaining files
				return;
			}
		}

		// checking if file already exists, we MUST prevent collisions beforehand
		// FS.renameSync otherwise will overwrite existing file with the new file on collision
		try {
			while (true) {
				// console.log(`newFilePath: ${newFilePath}, index: ${index}, newFileName: ${newFileName}`);
				// try to access the new file name and keep generating new names by incrementing index
				// unless we can not access, i.e. name is not used by existing file and error is raised.
				FS.accessSync(newFilePath);
				const logMessage = `${new Date().toISOString()}|${currentFilePath}|${newFilePath}|Collision\n`;
				FS.appendFileSync(RENAME_LOG_FILE, logMessage);
				index++
				// generating a new file name for collision
				let indexWithPadding = index.toString().padStart(3, '0');
				let newFileNameWithIndex = newFileName + '-' + indexWithPadding;
				newFilePath = PATH.join(newFileDir, (newFileNameWithIndex + currentFileExt));
				newFilePath = PATH.normalize(newFilePath);
			}
		} catch (err) {
			// file not found so we can rename/move now
			try {
				newFilePathRelative = newFilePath.replace(PWD + '\\public', '');
				FS.renameSync(currentFilePath, newFilePath);
				const logMessage = `${new Date().toISOString()}|${currentFilePath}|${newFilePath}|Success\n`;
				FS.appendFileSync(RENAME_LOG_FILE, logMessage);
				successCount++;
				undoEntries.push({
					imageId,
					oldFilePath: currentFilePath,
					newFilePath,
					oldFilePathRelative: currentFilePathRelative,
					newFilePathRelative,
					metadata: previousMetadata
				});
				let newImageName, newFolderName, newImageDetails;
				if (operation !== 'delete') {
					// updating IMAGE_PATHS	and METADATA_MAP
					IMAGE_PATHS[IMAGE_PATHS.indexOf(currentFilePathRelative)] = newFilePathRelative;
					renameKey(METADATA_MAP, currentFilePathRelative, newFilePathRelative);
					METADATA_MAP.get(newFilePathRelative).baseName = PATH.basename(newFilePathRelative);
					METADATA_MAP.get(newFilePathRelative).directory = PATH.dirname(newFilePathRelative);
					// getting new image data to update stuff on page
					newImageName = METADATA_MAP.get(newFilePathRelative).baseName;
					newFolderName = METADATA_MAP.get(newFilePathRelative).directory;
					// render .imagesidebar again
					newImageDetails = compileImageDetailsTemplate({
						imagePath: newFilePathRelative,
						imageLinkEscaped: encodeURIComponent(newFilePathRelative),
						imageName: newImageName,
						folderName: newFolderName,
						imageResolution: METADATA_MAP.get(newFilePathRelative).resolution,
						imageSizeReadable: METADATA_MAP.get(newFilePathRelative).sizeReadable
					})
					// console.log(newImageDetails);
				} else {
					IMAGE_PATHS.splice(IMAGE_PATHS.indexOf(currentFilePathRelative), 1);
					METADATA_MAP.delete(currentFilePathRelative);
				}
				newImagesData.set(imageId, {
					newFilePathRelative: newFilePathRelative,
					newImageTitle: newImageName,
					newSubTitle: newFolderName,
					newImageDetails: newImageDetails
				});
			} catch (err) {
				console.error(`Error renaming file: ${currentFilePath}: ${err.message}`, err);
				const logMessage = `${new Date().toISOString()}|${currentFilePath}|${newFilePath}|Fail: ${err}\n`;
				FS.appendFileSync(RENAME_LOG_FILE, logMessage);
				failCount++;
				newImagesData.set(imageId, 'fail');
			}
		}
	});

	if (undoEntries.length > 0) {
		undoHistory.push(undoEntries);
	}

	IMAGE_PATHS.sort();

	return {
		successCount: successCount,
		failCount: failCount,
		newImagesData: newImagesData,
		newFoldersCreated: newFoldersCreated
	};
}

function undoLastFileOperation(IMAGE_PATHS, METADATA_MAP) {
	const undoEntries = undoHistory[undoHistory.length - 1];
	if (!undoEntries) {
		return { successCount: 0, failCount: 0, newImagesData: new Map(), hasUndo: false };
	}

	let successCount = 0;
	let failCount = 0;
	const newImagesData = new Map();
	const remainingEntries = [];

	for (const entry of [...undoEntries].reverse()) {
		try {
			if (!FS.existsSync(entry.newFilePath)) {
				throw new Error('The changed file no longer exists');
			}
			if (FS.existsSync(entry.oldFilePath)) {
				throw new Error('The original path is now occupied');
			}

			FS.renameSync(entry.newFilePath, entry.oldFilePath);
			const existingMetadata = METADATA_MAP.get(entry.newFilePathRelative) || entry.metadata;
			if (existingMetadata) {
				existingMetadata.baseName = PATH.basename(entry.oldFilePathRelative);
				existingMetadata.directory = PATH.dirname(entry.oldFilePathRelative);
				METADATA_MAP.set(entry.oldFilePathRelative, existingMetadata);
			}
			METADATA_MAP.delete(entry.newFilePathRelative);

			const imagePathIndex = IMAGE_PATHS.indexOf(entry.newFilePathRelative);
			if (imagePathIndex !== -1) IMAGE_PATHS.splice(imagePathIndex, 1);
			if (!IMAGE_PATHS.includes(entry.oldFilePathRelative)) IMAGE_PATHS.push(entry.oldFilePathRelative);

			const restoredMetadata = METADATA_MAP.get(entry.oldFilePathRelative);
			const newImageDetails = restoredMetadata ? compileImageDetailsTemplate({
				imagePath: entry.oldFilePathRelative,
				imageLinkEscaped: encodeURIComponent(entry.oldFilePathRelative),
				imageName: restoredMetadata.baseName,
				folderName: restoredMetadata.directory,
				imageResolution: restoredMetadata.resolution,
				imageSizeReadable: restoredMetadata.sizeReadable
			}) : null;
			newImagesData.set(entry.imageId, {
				newFilePathRelative: entry.oldFilePathRelative,
				newImageTitle: restoredMetadata?.baseName,
				newSubTitle: restoredMetadata?.directory,
				newImageDetails
			});
			successCount++;
		} catch (error) {
			console.error(`Unable to undo file operation for ${entry.newFilePath}: ${error.message}`);
			remainingEntries.push(entry);
			failCount++;
		}
	}

	if (remainingEntries.length > 0) {
		undoHistory[undoHistory.length - 1] = remainingEntries.reverse();
	} else {
		undoHistory.pop();
	}
	IMAGE_PATHS.sort();

	return {
		successCount,
		failCount,
		newImagesData,
		hasUndo: undoHistory.length > 0
	};
}

module.exports = {
	readImageFiles,
	initializeImagesMetadata,
	insertMetadataToDB,
	shuffle,
	sortByPath,
	sortByName,
	sortBySize,
	sortByModifiedTime,
	sortByDimensions,
	renameKey,
	getImagesMetadata,
	moveRenameFiles,
	undoLastFileOperation
}