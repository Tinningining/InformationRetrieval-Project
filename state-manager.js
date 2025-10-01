// state-manager.js
const fs = require('fs').promises;
const path = require('path');

class CrawlerStateManager {
    constructor(statePath = './crawler-state') {
        this.statePath = statePath;
        this.stateFiles = {
            queue: path.join(statePath, 'queue.json'),
            urls: path.join(statePath, 'urls.json'),
            links: path.join(statePath, 'links.json'),
            urlToId: path.join(statePath, 'urlToId.json'),
            visitedUrls: path.join(statePath, 'visitedUrls.json')
        };
        this.state = {
            queue: [],
            urls: new Set(),
            links: new Map(),
            urlToId: new Map(),
            visitedUrls: new Set()
        };
    }

    // 确保状态目录存在
    async ensureStateDirectory() {
        try {
            await fs.mkdir(this.statePath, { recursive: true });
        } catch (error) {
            console.error('Error creating state directory:', error);
            throw error;
        }
    }

    // 将 Map 和 Set 转换为可序列化的格式
    serializeState() {
        return {
            queue: this.state.queue,
            urls: Array.from(this.state.urls),
            links: Array.from(this.state.links.entries()),
            urlToId: Array.from(this.state.urlToId.entries()),
            visitedUrls: Array.from(this.state.visitedUrls)
        };
    }

    // 从序列化格式恢复 Map 和 Set
    deserializeState(data) {
        this.state.queue = data.queue || [];
        this.state.urls = new Set(data.urls || []);
        this.state.links = new Map(data.links || []);
        this.state.urlToId = new Map(data.urlToId || []);
        this.state.visitedUrls = new Set(data.visitedUrls || []);
    }

    // 保存状态到文件
    async saveState() {
        try {
            await this.ensureStateDirectory();
            const serializedState = this.serializeState();
            
            // 为每个状态组件创建单独的文件
            for (const [key, filePath] of Object.entries(this.stateFiles)) {
                await fs.writeFile(
                    filePath, 
                    JSON.stringify(serializedState[key], null, 2)
                );
            }
            console.log('Crawler state saved successfully');
        } catch (error) {
            console.error('Error saving crawler state:', error);
            throw error;
        }
    }

    // 从文件加载状态
    async loadState() {
        try {
            const loadedState = {};
            
            // 尝试加载每个状态文件
            for (const [key, filePath] of Object.entries(this.stateFiles)) {
                try {
                    const fileContent = await fs.readFile(filePath, 'utf8');
                    loadedState[key] = JSON.parse(fileContent);
                } catch (error) {
                    if (error.code === 'ENOENT') {
                        console.log(`No existing state file for ${key}`);
                        loadedState[key] = key === 'queue' ? [] : [];
                    } else {
                        throw error;
                    }
                }
            }

            this.deserializeState(loadedState);
            console.log('Crawler state loaded successfully');
        } catch (error) {
            console.error('Error loading crawler state:', error);
            throw error;
        }
    }

    // Getter methods
    getQueue() { return this.state.queue; }
    getUrls() { return this.state.urls; }
    getLinks() { return this.state.links; }
    getUrlToId() { return this.state.urlToId; }
    getVisitedUrls() { return this.state.visitedUrls; }

    // Setter methods
    setQueue(queue) { this.state.queue = queue; }
    addToUrls(url) { this.state.urls.add(url); }
    // setLinks(url, linkedUrls) { this.state.links.set(url, linkedUrls); }
    setLinks(links) { this.state.links = links; }
    // setUrlToId(url, id) { this.state.urlToId.set(url, id); }
    setUrlToId(urlToId) { this.state.urlToId = urlToId; }
    addToVisitedUrls(url) { this.state.visitedUrls.add(url); }
}

module.exports = CrawlerStateManager;