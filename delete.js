// delete.js
const { Client } = require('@elastic/elasticsearch');
const client = new Client({ node: 'http://localhost:9200', log: 'trace'}); // 创建 Elasticsearch 客户端
const fs = require('fs').promises;
// const path = require('path');

// 使用 fetch 删除所有网页数据
async function deleteAllPages(name) {
    try {
      const response = await client.indices.delete({
          index: `${name}`,  // 要删除的索引名称
        });
      console.log(response);  // 打印删除结果
    } catch (error) {
      console.error('Error deleting pages:', error);
    }
  }
  
  // 调用删除函数
  index_name = 'news';
  deleteAllPages(index_name);

  index_name = 'query_logs';
  deleteAllPages(index_name);

  index_name = 'user_logs';
  deleteAllPages(index_name);

  // 如果提供了文件夹路径，则删除对应文件夹
  const folderPath1 = './crawler-state';
  if (folderPath1) {
    try {
      fs.rm(folderPath1, { recursive: true, force: true });
      console.log(`Successfully deleted folder: ${folderPath1}`);
    } catch (folderError) {
      console.error(`Error deleting folder ${folderPath1}:`, folderError);
    }
  }

  const folderPath2 = './webpage_snapshots';
  if (folderPath2) {
    try {
      fs.rm(folderPath2, { recursive: true, force: true });
      console.log(`Successfully deleted folder: ${folderPath2}`);
    } catch (folderError) {
      console.error(`Error deleting folder ${folderPath2}:`, folderError);
    }
  }