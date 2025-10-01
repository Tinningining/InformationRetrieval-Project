// crawler.js
const { Client } = require('@elastic/elasticsearch');
const axios = require('axios');
const cheerio = require('cheerio');
const CrawlerStateManager = require('./state-manager');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

class WebpageSnapshot {
    constructor(options = {}) {
      this.storageDir = options.storageDir || 'simple_snapshots';
      this.setupStorage();
    }
  
    async setupStorage() {
      try {
        await fs.mkdir(this.storageDir, { recursive: true });
        console.log(`Storage directory created: ${this.storageDir}`);
      } catch (error) {
        console.error('Error creating storage directory:', error);
      }
    }
  
    generateSnapshotId(url) {
      return crypto.createHash('sha256').update(url).digest('hex');
    }
  
    async saveSnapshot(url, html) {
      const snapshotId = this.generateSnapshotId(url);
      const timestamp = new Date().toISOString();
  
      // Create metadata section to display at the top of the page
      const metadataHtml = `
        <div style="background-color: #f8f9fa; padding: 15px; margin-bottom: 20px; border: 1px solid #dee2e6; border-radius: 4px;">
          <h2 style="margin-top: 0; color: #333;">网页快照信息</h2>
          <p><strong>原始URL:</strong> <a href="${url}">${url}</a></p>
          <p><strong>快照ID:</strong> ${snapshotId}</p>
          <p><strong>捕获时间:</strong> ${timestamp}</p>
          <hr style="border-top: 1px solid #dee2e6; margin: 10px 0;">
          <p style="color: #666; margin-bottom: 0;">以下是原始网页内容</p>
        </div>
      `;
  
      // Find the <body> tag to insert metadata
      let modifiedHtml = html;
      if (html.toLowerCase().includes('<body')) {
        modifiedHtml = html.replace(/<body[^>]*>/, match => `${match}${metadataHtml}`);
      } else {
        // If no body tag is found, add it along with metadata
        modifiedHtml = `
          <html>
            <body>
              ${metadataHtml}
              ${html}
            </body>
          </html>
        `;
      }
  
      // Add metadata as HTML comments for reference
      const htmlWithMetadata = `<!--
  Snapshot Metadata:
  URL: ${url}
  Snapshot ID: ${snapshotId}
  Timestamp: ${timestamp}
  -->
  ${modifiedHtml}`;
  
      // Save the HTML file with metadata
      const filename = path.join(this.storageDir, `${snapshotId}.html`);
      await fs.writeFile(filename, htmlWithMetadata);
  
      return snapshotId;
    }
  
    async captureWebpage(url) {
      try {
        // Get webpage content
        const response = await axios.get(url, {
            timeout: 30000,  // 30秒超时
            headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }
        });
  
        // Save snapshot
        const snapshotId = await this.saveSnapshot(url, response.data);
        console.log(`Successfully captured snapshot for ${url} with ID ${snapshotId}`);
        return snapshotId;
  
      } catch (error) {
        console.error(`Error capturing ${url}:`, error);
        throw error;
      }
    }
  
    async getSnapshot(snapshotId) {
      try {
        const filepath = path.join(this.storageDir, `${snapshotId}.html`);
        const content = await fs.readFile(filepath, 'utf8');
        return content;
      } catch (error) {
        console.error(`Error retrieving snapshot ${snapshotId}:`, error);
        throw error;
      }
    }
  }

  const snapshot = new WebpageSnapshot({
    storageDir: 'webpage_snapshots'
  });

class Crawler {
    constructor(config) {
        this.client = new Client({ node: 'http://localhost:9200' });
        this.indexName = config.indexName;
        this.startUrl = config.startUrl;
        this.prefixUrl = config.prefixUrl;
        this.maxPages = config.maxPages || 50;
        this.timeout = config.timeout || 30000; // // 添加默认超时时间设置，默认30秒
        this.fileExtensions = /\.(pdf|docx?|xlsx?|pptx?|txt|jpg|jpeg|png|gif|bmp|tiff|svg|mp3|wav|ogg|flac|aac|mp4|avi|mov|mkv|webm|zip|rar|tar|gz|7z|csv|epub|odt|rtf)$/i;
        this.fileDocuments = /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|epub|json|odt|rtf)$/i;
        
        // 初始化状态管理器
        this.stateManager = new CrawlerStateManager();
    }

    async initialize() {
        // 加载之前的状态
        await this.stateManager.loadState();
        
        // 如果队列为空，添加起始URL
        const queue = this.stateManager.getQueue();
        if (queue.length === 0) {
            queue.push(this.startUrl);
            this.stateManager.setQueue(queue);
        }
    }

    async scrapeWebPage(url) {
        // 检查是否已经访问过
        let visitedUrls = this.stateManager.getVisitedUrls();
        if (visitedUrls.has(url)) {
            return null;
        }
    
        // 标记为已尝试访问，无论成功与否
        this.stateManager.addToVisitedUrls(url);
        visitedUrls = this.stateManager.getVisitedUrls();
        
        try {
            // 配置 axios 请求
            const response = await axios.get(url, {
                timeout: this.timeout,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                },
                validateStatus: function (status) {
                    return status >= 200 && status < 300;
                }
            });
    
            // 只有成功获取内容后，才进行后续处理
            const $ = cheerio.load(response.data);
            const title = $('title').text();
            const anchors = [];
            const content = $('body').text();
            const files = [];
    
            // 处理页面上的链接
            $('a').each((i, el) => {
                try {
                    const anchorText = $(el).text();
                    const link = $(el).attr('href');
                    if (link) {
                        const absoluteLink = link.startsWith('http') ? link : new URL(link, url).href;
    
                        // if (absoluteLink.startsWith(this.prefixUrl) && !this.fileExtensions.test(absoluteLink)) {
                        if (absoluteLink.includes(this.prefixUrl) && !this.fileExtensions.test(absoluteLink)) {
                            if (!visitedUrls.has(absoluteLink)) {
                                const queue = this.stateManager.getQueue();
                                queue.push(absoluteLink);
                                this.stateManager.setQueue(queue);
                            }
    
                            const links = this.stateManager.getLinks();
                            if (!links.has(absoluteLink)) {
                                links.set(absoluteLink, []);
                            }
                            links.get(absoluteLink).push(url);
                            this.stateManager.setLinks(links);
                        }
    
                        if (anchorText && absoluteLink) {
                            anchors.push({ text: anchorText, url: absoluteLink });
                            if (this.fileDocuments.test(absoluteLink)) {
                                files.push({ text: anchorText, url: absoluteLink });
                            }
                        }
                    }
                } catch (error) {
                    console.log(`Error processing link in ${url}: ${error.message}`);
                    return null;
                }
            });
    
            // 内容获取成功，创建快照并标记为有效URL
            const snapshotId = await snapshot.captureWebpage(url);
            console.log(`Created snapshot: ${snapshotId}`);
            
            // 只有成功获取内容后，才将URL添加到urls集合
            this.stateManager.addToUrls(url);
    
            return { title, snapshotId, url, files, anchors, content };
    
        } catch (error) {
            if (axios.isAxiosError(error)) {
                if (error.code === 'ECONNABORTED') {
                    console.log(`Timeout while accessing ${url}: ${error.message}`);
                } else if (error.response) {
                    console.log(`HTTP ${error.response.status} error for ${url}: ${error.message}`);
                } else {
                    console.log(`Network error while accessing ${url}: ${error.message}`);
                }
            } else {
                console.log(`Unexpected error while scraping ${url}: ${error.message}`);
            }
            return null;
        }
    }

    async saveToElasticsearch(url) {
        const pageData = await this.scrapeWebPage(url);
        if (pageData) {
            const { title, snapshotId, url: pageUrl, files, anchors, content } = pageData;
            try {
                const response = await this.client.index({
                    index: this.indexName,
                    document: {
                        title: title,
                        snapshotId: snapshotId,
                        url: pageUrl,
                        files: files,
                        anchors: anchors,
                        content: content,
                        pagerank: 0,
                    },
                });
                const documentId = response._id;
                const urlToId = this.stateManager.getUrlToId();
                urlToId.set(pageUrl, documentId);
                this.stateManager.setUrlToId(urlToId); //
                console.log(`Page data saved: ${pageUrl}`);

                // const snapshotId = await snapshot.captureWebpage(url);
                // console.log(`Created snapshot: ${snapshotId}`);
            } catch (error) {
                console.error(`Error saving to Elasticsearch: ${error}`);
            }
        }
    }

    async calculatePageRank(dampingFactor = 0.85, iterations = 100) {
        const links = this.stateManager.getLinks();
        const pageRankScores = new Map();
        const numPages = links.size;
        console.log(numPages);

        // Initialize PageRank scores
        for (let url of links.keys()) {
            pageRankScores.set(url, 1 / numPages);
        }

        // Iterate to calculate PageRank
        for (let i = 0; i < iterations; i++) {
            const newPageRankScores = new Map();
            for (let url of links.keys()) {
                let sum = 0;
                const incomingLinks = links.get(url) || [];

                for (let incomingLink of incomingLinks) {
                    const outgoingLinks = links.get(incomingLink) || [];
                    const incomingLinkScore = pageRankScores.get(incomingLink);
                    if (incomingLinkScore !== undefined) {
                        if (outgoingLinks.length > 0) {
                            sum += incomingLinkScore / outgoingLinks.length;
                        } else {
                            sum += incomingLinkScore / numPages;
                        }
                    }
                }
                const newScore = (1 - dampingFactor) / numPages + dampingFactor * sum;
                newPageRankScores.set(url, newScore);
            }
            
            // Update PageRank scores for the next iteration
            for (let [url, score] of newPageRankScores) {
                pageRankScores.set(url, score);
            }
        }

        return pageRankScores;
    }


    async updatePagerank() {
        try {
            // 计算 PageRank
            // const links = this.stateManager.getLinks();
            const pagerankScores = await this.calculatePageRank();
            const urls = this.stateManager.getUrls();
            const urlToId = this.stateManager.getUrlToId();
            
            let successCount = 0;
            let failureCount = 0;
    
            // 逐个更新每个页面的 PageRank
            for (let pageUrl of urls) {
                try {
                    const pagerank = pagerankScores.get(pageUrl);
                    if (pagerank !== undefined) {
                        const documentId = urlToId.get(pageUrl);
                        if (documentId) {
                            await this.client.update({
                                index: this.indexName,
                                id: documentId,
                                doc: {
                                    pagerank: pagerank
                                }
                            });
                            successCount++;
                            // console.log(`Updated PageRank for ${pageUrl}: ${pagerank}`);
                        }
                    }
                } catch (updateError) {
                    failureCount++;
                    console.error(`Failed to update PageRank for ${pageUrl}:`, updateError.message);
                    
                    // 可以选择等待一小段时间后继续
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
            }
    
            console.log(`PageRank update completed. Success: ${successCount}, Failed: ${failureCount}`);
        } catch (error) {
            console.error('Error in PageRank update process:', error.message);
        }
    }

    // ... 其他方法保持不变，但使用 stateManager 来访问状态 ...

    async crawlSite() {
        let crawledPages = 0;
        const queue = this.stateManager.getQueue();
        
        while (queue.length > 0 && crawledPages < this.maxPages) {
            const currentUrl = queue.shift();
            this.stateManager.setQueue(queue);
            const visitedUrls = this.stateManager.getVisitedUrls();
            if (visitedUrls.has(currentUrl)) {
                continue;
            }
            await this.saveToElasticsearch(currentUrl);
            crawledPages++;
            console.log(`Crawled pages: ${crawledPages}/${this.maxPages}`);
            
            // 定期保存状态
            if (crawledPages % 10 === 0) {
                await this.stateManager.saveState();
            }
        }
        
        // 爬取结束后保存最终状态
        await this.stateManager.saveState();
        console.log(`Crawling finished. Total pages crawled: ${crawledPages}`);
    }

    async start() {
        await this.initialize();
        await this.crawlSite();
        await this.updatePagerank();
    }
}

// 使用示例
async function main() {
    const config = {
        indexName: 'news',
        startUrl: 'http://news.nankai.edu.cn/index.shtml',
        // prefixUrl: 'http://news.nankai.edu.cn',
        prefixUrl: 'nankai.edu.cn',
        maxPages: 5000,
        timeout: 30000  // 30秒超时
    };

    const crawler = new Crawler(config);
    await crawler.start();
}

main();