const PATH = require('path');
const FS = require('fs').promises;
const ffmpeg = require('fluent-ffmpeg');
const { parentPort, workerData } = require('worker_threads');
const { readMediaAttributes } = require('leather');
const { VIDEO_EXTENSIONS } = require('./constants');

if (workerData?.ffprobePath) {
	ffmpeg.setFfprobePath(workerData.ffprobePath);
}

async function extractMetadata({ imagePath, absolutePath, extension }) {
	const isVideo = VIDEO_EXTENSIONS.includes(extension.toLowerCase());
	const isJxl = extension.toLowerCase() === '.jxl';
	const fileAttrs = isJxl
		? { width: 0, height: 0, mime: 'image/jxl' }
		: readMediaAttributes(absolutePath);
	const stats = await FS.stat(absolutePath);
	if (!stats.size) {
		return { ok: false, error: 'File is empty' };
	}

	let width = fileAttrs.width || 0;
	let height = fileAttrs.height || 0;
	if (!width || !height) {
		const ffprobeMetadata = await new Promise((resolve, reject) => {
			ffmpeg.ffprobe(absolutePath, (error, metadata) => {
				if (error) return reject(error);
				resolve(metadata);
			});
		});
		const stream = ffprobeMetadata.streams?.find(item => item.width && item.height);
		width = stream?.width || 400;
		height = stream?.height || 300;
	}

	width = width || 400;
	height = height || 300;
	const sizeKB = (stats.size / 1024).toFixed(2);
	const sizeMB = (stats.size / 1048576).toFixed(2);
	const sizeReadable = sizeMB >= 1
		? `${sizeMB} MB`
		: sizeKB >= 1
			? `${sizeKB} KB`
			: `${stats.size} B`;

	return {
		ok: true,
		metadata: {
			baseName: PATH.basename(imagePath),
			directory: PATH.dirname(imagePath),
			width,
			height,
			resolution: `${width} x ${height}`,
			sizeBytes: stats.size,
			sizeReadable,
			mime: fileAttrs.mime,
			type: isVideo ? 'video' : 'image',
			modifiedTime: stats.mtime.toISOString()
		}
	};
}

parentPort.on('message', async job => {
	try {
		const result = await extractMetadata(job);
		parentPort.postMessage({ id: job.id, ...result });
	} catch (error) {
		parentPort.postMessage({ id: job.id, ok: false, error: error.message });
	}
});