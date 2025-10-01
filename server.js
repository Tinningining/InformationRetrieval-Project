// server.js
const express = require('express');
const path = require('path');
const { Client } = require('@elastic/elasticsearch');

const bcrypt = require('bcrypt'); // 用于密码哈希
const mongoose = require('mongoose'); // 用于数据库交互
const jwt = require('jsonwebtoken');
// const crypto = require('crypto');

// 创建 Elasticsearch 客户端
const client = new Client({ node: 'http://localhost:9200' });
const app = express();
const port = 3000;

// 解析 JSON 请求体
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/webpage_snapshots', express.static(path.join(__dirname, 'webpage_snapshots')));

// 数据库连接 (替换为你的数据库连接字符串) "pid":20176,"port":27017
// mongod   --dbpath D:\Mongodb\data\db
mongoose.connect('mongodb://localhost:27017/login_system')
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('Failed to connect to MongoDB:', err));

// 用户 Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
});

const User = mongoose.model('User', userSchema);

// 注册路由
app.post('/register', async (req, res) => {
  try {
    const { username, password } = req.body;
    // 检查用户名是否已存在
    const existingUser = await User.findOne({ username });
    if (existingUser) {
      return res.status(409).json({ message: 'Username already exists' });
    }
    // 密码哈希
    const hashedPassword = await bcrypt.hash(password, 10); // 10 是 saltRounds，数值越大安全性越高，但计算成本也越高
    // 创建新用户
    const newUser = new User({
      username,
      password: hashedPassword,
    });
    await newUser.save();
    res.status(201).json({ message: 'User registered successfully' });
  } catch (err) {
    console.error('Error during registration:', err);
    res.status(500).json({ message: 'Registration failed' });
  }
});

// 登录路由
app.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ username });
    if (!user) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }
    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }
    //  登录成功，在这里你可以生成 JWT 或设置 session 等
    //  例如使用 JWT:
    const token = jwt.sign({ userId: user._id }, 'your_secret_key');
    res.json({ token });
    // res.json({ message: 'Login successful' }); //  简化示例，实际应用中应返回 token
  } catch (err) {
    console.error('Error during login:', err);
    res.status(500).json({ message: 'Login failed' });
  }
});

// 中间件函数，用于验证 token
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // 获取 Bearer <token> 中的 token
  if (token == null) return res.sendStatus(401); // 没有提供 token
  jwt.verify(token, 'your_secret_key', (err, user) => { // 使用你的 secret key 验证
    if (err) return res.sendStatus(403); // Token 无效
    req.user = user; // 将用户信息添加到 req 对象中，方便后续使用
    next(); // 继续处理请求
  });
}

// 站内查询接口
app.get('/search', authenticateToken, async (req, res) => {
  // 从请求的查询参数中获取 query 和 indexName
  const { query, indexName } = req.query;
  const shouldExplain = true; // 设置 explain 参数为 true

  if (!query || !indexName) {
    return res.status(400).send('Both query and indexName are required');
  }

  try {
    const response = await client.search({
      index: indexName,
      body: {
          query: {
              function_score: {
                  query: {
                    match_phrase: {
                          title: {
                              query: query,
                              analyzer: "ik_smart_with_stopwords"
                          }
                      }
                  },
                  functions: [
                      {
                        field_value_factor: {
                            field: "pagerank",
                            factor: 100, //  pagerank 的权重因子，可以调整
                            missing: 0 //  如果 pagerank 缺失，则使用 0
                        }
                      }
                  ],
                  boost_mode: "sum", //  将 pagerank 和 _score 相加
                  score_mode: "sum"  //  将多个 functions 的分数相加
              }
          },
          explain: shouldExplain,
          size: 20, // 设置返回的最大结果数量为 20
          // from: 10, // 从第 11 个结果开始返回
          // highlight: {  // 添加高亮字段
          //   fields: {
          //     title: {}  // 高亮 title 字段
          //   }
          // }
      }
  });

  // 保存查询日志到 Elasticsearch
  const logEntry = {
    user_id: req.user.userId,
    query: query,
    search_time: new Date(),
    suggest: query
  };

  // 将日志存储到 'query_logs' 索引
  await client.index({
    index: 'query_logs',
    document: logEntry
  });

  const urlsToUpdate = response.hits.hits.map(hit => hit._source.url);
  const urlToTitleMap = new Map();
  for (const hit of response.hits.hits) {
    urlToTitleMap.set(hit._source.url, hit._source.title); // 假设 response.hits.hits 包含 title 信息
  }

    let docId;
    const userActivityDoc = await client.search({
        index: 'user_logs',
        query: {
            term: { user_id: req.user.userId }
        }
    });
    if (userActivityDoc.hits.hits.length > 0) {
        docId = userActivityDoc.hits.hits[0]._id;
    } else {
        await client.index({
            index: 'user_logs',
            id: req.user.userId, // 使用 user_id 作为文档 ID
            document: {
                user_id: req.user.userId,
                page_activities: []
            }
        });
        docId = req.user.userId; // 直接使用 user_id 作为 docId
    }

    // 获取已存在的 URL 记录
    const existingActivityResponse = await client.search({
      index: 'user_logs',
      query: {
        bool: {
          must: [
            { term: { user_id: req.user.userId } }
          ]
        }
      },
      _source: ["page_activities.url"] // 只获取必要的字段
    });

    const existingUrls = new Set(
      existingActivityResponse.hits.hits.flatMap(hit => 
        hit._source.page_activities?.map(activity => activity.url) || [] // 如果 page_activities 为空或不存在，返回空数组
      )
    );
    
    const urlsToAdd = urlsToUpdate.filter(url => !existingUrls.has(url)); // 找出需要新增的 URL
    const urlsToUpdateExisting = urlsToUpdate.filter(url => existingUrls.has(url)); // 更新已存在的 URL 的 query_count
    // console.log(urlsToUpdateExisting);
    // console.log(urlsToAdd);

    const { _source } = await client.get({ index: 'user_logs', id: docId });
    //  复制现有 page_activities 数组，避免直接修改原始数据
    let updatedPageActivities = _source.page_activities ? [..._source.page_activities] : [];
    // 更新现有 URL 的查询计数
    for (const item of updatedPageActivities) {
      for (const urlToUpdate of urlsToUpdateExisting) {
        if (item.url === urlToUpdate) {
          item.query_count++;
          break;
        }
      }
    }
    // 添加新的 URL
    for (const urlToAdd of urlsToAdd) {
      const found = updatedPageActivities.some(item => item.url === urlToAdd);
      if (!found) {
        const title = urlToTitleMap.get(urlToAdd); // 获取对应的 title
        updatedPageActivities.push({
          url: urlToAdd,
          title: title,
          query_count: 1,
          click_count: 0,
        });
      }
    }

    // 使用 doc 更新文档
    await client.update({
      index: 'user_logs',
      id: docId,
      doc: {
        page_activities: updatedPageActivities // 更新后的数组
      },
      refresh: true, // 可选：立即刷新索引以使更改可见
    });

    res.json({ results: response.hits.hits });

    const results = response.hits.hits.map(hit => {
      const result = {
        title: hit._source.title,
        url: hit._source.url,
        score: hit._score
      };
      if (shouldExplain) {
        result.explanation = hit._explanation; // 添加 explanation 字段
      }
      return result;
    });
    console.log(JSON.stringify(results[0], null, 2));  // 格式化输出
  } catch (error) {
    console.error('Error occurred:', error);  // 打印错误信息，方便调试
    res.status(500).json({
      error: 'Failed to perform search',
      details: error.meta ? error.meta.body : 'Unknown error occurred',
    });
  }
});

// 短语查询接口
app.get('/term-search', authenticateToken, async (req, res) => {
  // 从请求的查询参数中获取 query 和 indexName
  const { query, indexName } = req.query;
  const shouldExplain = true; // 设置 explain 参数为 true

  if (!query || !indexName) {
    return res.status(400).send('Both query and indexName are required');
  }

  try {
    const response = await client.search({
      index: indexName,
      body: {
          query: {
              // function_score: {
              //     query: {
              //       match: {
              //             title: {
              //                 query: query,
              //                 analyzer: "ik_smart_with_stopwords"
              //             }
              //         }
              //     },
              function_score: {
                  query: {
                    multi_match: {
                        query: query,
                        type: "best_fields",
                        fields: [
                            "title^3",           // 完整匹配权重最高
                            "title.raw^2",       // 精确匹配次之
                            "title.analyzed^1"   // 分词匹配权重最低
                        ],
                        analyzer: "ik_smart_with_stopwords"
                    }
                  },
                  functions: [
                      {
                        field_value_factor: {
                            field: "pagerank",
                            factor: 100, //  pagerank 的权重因子，可以调整
                            missing: 0 //  如果 pagerank 缺失，则使用 0
                        }
                      }
                  ],
                  boost_mode: "sum", //  将 pagerank 和 _score 相加
                  score_mode: "sum"  //  将多个 functions 的分数相加
              }
          },
          explain: shouldExplain,
          size: 20, // 设置返回的最大结果数量为 20
          // from: 10, // 从第 11 个结果开始返回
          // highlight: {  // 添加高亮字段
          //   fields: {
          //     title: {}  // 高亮 title 字段
          //   }
          // }
      }
  });

  // 保存查询日志到 Elasticsearch
  const logEntry = {
    user_id: req.user.userId,
    query: query,
    search_time: new Date(),
    suggest: query
  };

  // 将日志存储到 'query_logs' 索引
  await client.index({
    index: 'query_logs',
    document: logEntry
  });

  const urlsToUpdate = response.hits.hits.map(hit => hit._source.url);
  const urlToTitleMap = new Map();
  for (const hit of response.hits.hits) {
    urlToTitleMap.set(hit._source.url, hit._source.title); // 假设 response.hits.hits 包含 title 信息
  }

    let docId;
    const userActivityDoc = await client.search({
        index: 'user_logs',
        query: {
            term: { user_id: req.user.userId }
        }
    });
    if (userActivityDoc.hits.hits.length > 0) {
        docId = userActivityDoc.hits.hits[0]._id;
    } else {
        await client.index({
            index: 'user_logs',
            id: req.user.userId, // 使用 user_id 作为文档 ID
            document: {
                user_id: req.user.userId,
                page_activities: []
            }
        });
        docId = req.user.userId; // 直接使用 user_id 作为 docId
    }

    // 获取已存在的 URL 记录
    const existingActivityResponse = await client.search({
      index: 'user_logs',
      query: {
        bool: {
          must: [
            { term: { user_id: req.user.userId } }
          ]
        }
      },
      _source: ["page_activities.url"] // 只获取必要的字段
    });

    const existingUrls = new Set(
      existingActivityResponse.hits.hits.flatMap(hit => 
        hit._source.page_activities?.map(activity => activity.url) || [] // 如果 page_activities 为空或不存在，返回空数组
      )
    );
    
    const urlsToAdd = urlsToUpdate.filter(url => !existingUrls.has(url)); // 找出需要新增的 URL
    const urlsToUpdateExisting = urlsToUpdate.filter(url => existingUrls.has(url)); // 更新已存在的 URL 的 query_count
    // console.log(urlsToUpdateExisting);
    // console.log(urlsToAdd);

    const { _source } = await client.get({ index: 'user_logs', id: docId });
    //  复制现有 page_activities 数组，避免直接修改原始数据
    let updatedPageActivities = _source.page_activities ? [..._source.page_activities] : [];
    // 更新现有 URL 的查询计数
    for (const item of updatedPageActivities) {
      for (const urlToUpdate of urlsToUpdateExisting) {
        if (item.url === urlToUpdate) {
          item.query_count++;
          break;
        }
      }
    }
    // 添加新的 URL
    for (const urlToAdd of urlsToAdd) {
      const found = updatedPageActivities.some(item => item.url === urlToAdd);
      if (!found) {
        const title = urlToTitleMap.get(urlToAdd); // 获取对应的 title
        updatedPageActivities.push({
          url: urlToAdd,
          title: title,
          query_count: 1,
          click_count: 0,
        });
      }
    }

    // 使用 doc 更新文档
    await client.update({
      index: 'user_logs',
      id: docId,
      doc: {
        page_activities: updatedPageActivities // 更新后的数组
      },
      refresh: true, // 可选：立即刷新索引以使更改可见
    });

    // console.log(updatedPageActivities)

    res.json({ results: response.hits.hits });

    // const mapping = await client.indices.getMapping({ index: 'user_logs' });
    // console.log(JSON.stringify(mapping, null, 2)); // 格式化输出以便于阅读
    // console.log(response.hits.hits.length);
    // console.log(response.hits.hits);

    const results = response.hits.hits.map(hit => {
      const result = {
        title: hit._source.title,
        url: hit._source.url,
        score: hit._score
      };
      if (shouldExplain) {
        result.explanation = hit._explanation; // 添加 explanation 字段
      }
      return result;
    });
    console.log(JSON.stringify(results[0], null, 2));  // 格式化输出
  } catch (error) {
    console.error('Error occurred:', error);  // 打印错误信息，方便调试
    res.status(500).json({
      error: 'Failed to perform search',
      details: error.meta ? error.meta.body : 'Unknown error occurred',
    });
  }
});

// 通配查询接口
app.get('/wildcard-search', authenticateToken, async (req, res) => {
  const { query, indexName } = req.query;

  if (!query || !indexName) {
    return res.status(400).send('Both query and indexName are required');
  }

  try {
    const response = await client.search({
      index: indexName,
      body: {
        query: {
          wildcard: {
            title: {
              value: query, // 直接使用用户输入的通配符查询
            }
          }
        }
      }
    });

    // 保存查询日志到 Elasticsearch
    const logEntry = {
      user_id: req.user.userId,
      query: query,
      search_time: new Date(),
      suggest: query
    };

    // 将日志存储到 'query_logs' 索引
    await client.index({
      index: 'query_logs',
      document: logEntry
    });

    const urlsToUpdate = response.hits.hits.map(hit => hit._source.url);
    const urlToTitleMap = new Map();
    for (const hit of response.hits.hits) {
      urlToTitleMap.set(hit._source.url, hit._source.title); // 假设 response.hits.hits 包含 title 信息
    }
  
      let docId;
      const userActivityDoc = await client.search({
          index: 'user_logs',
          query: {
              term: { user_id: req.user.userId }
          }
      });
      if (userActivityDoc.hits.hits.length > 0) {
          docId = userActivityDoc.hits.hits[0]._id;
      } else {
          await client.index({
              index: 'user_logs',
              id: req.user.userId, // 使用 user_id 作为文档 ID
              document: {
                  user_id: req.user.userId,
                  page_activities: []
              }
          });
          docId = req.user.userId; // 直接使用 user_id 作为 docId
      }
  
      // 获取已存在的 URL 记录
      const existingActivityResponse = await client.search({
        index: 'user_logs',
        query: {
          bool: {
            must: [
              { term: { user_id: req.user.userId } }
            ]
          }
        },
        _source: ["page_activities.url"] // 只获取必要的字段
      });
  
      const existingUrls = new Set(
        existingActivityResponse.hits.hits.flatMap(hit => 
          hit._source.page_activities?.map(activity => activity.url) || [] // 如果 page_activities 为空或不存在，返回空数组
        )
      );
      
      const urlsToAdd = urlsToUpdate.filter(url => !existingUrls.has(url)); // 找出需要新增的 URL
      const urlsToUpdateExisting = urlsToUpdate.filter(url => existingUrls.has(url)); // 更新已存在的 URL 的 query_count
      // console.log(urlsToUpdateExisting);
      // console.log(urlsToAdd);
  
      const { _source } = await client.get({ index: 'user_logs', id: docId });
      //  复制现有 page_activities 数组，避免直接修改原始数据
      let updatedPageActivities = _source.page_activities ? [..._source.page_activities] : [];
      // 更新现有 URL 的查询计数
      for (const item of updatedPageActivities) {
        for (const urlToUpdate of urlsToUpdateExisting) {
          if (item.url === urlToUpdate) {
            item.query_count++;
            break;
          }
        }
      }
      // 添加新的 URL
      for (const urlToAdd of urlsToAdd) {
        const found = updatedPageActivities.some(item => item.url === urlToAdd);
        if (!found) {
          const title = urlToTitleMap.get(urlToAdd); // 获取对应的 title
          updatedPageActivities.push({
            url: urlToAdd,
            title: title,
            query_count: 1,
            click_count: 0,
          });
        }
      }
  
      // 使用 doc 更新文档
      await client.update({
        index: 'user_logs',
        id: docId,
        doc: {
          page_activities: updatedPageActivities // 更新后的数组
        },
        refresh: true, // 可选：立即刷新索引以使更改可见
      });
  
      // console.log(updatedPageActivities)

    res.json({ results: response.hits.hits });
    
  } catch (error) {
    console.error('Error occurred in wildcard search:', error);  // 打印错误信息，方便调试
    res.status(500).json({
      error: 'Failed to perform wildcard search',
      details: error.meta ? error.meta.body : 'Unknown error occurred',
    });
  }
});

// 文件查询接口
app.get('/file-search', authenticateToken, async (req, res) => {
  // 从请求的查询参数中获取 query 和 indexName
  const { query, indexName } = req.query;
  // const shouldExplain = true; // 设置 explain 参数为 true

  if (!query || !indexName) {
    return res.status(400).send('Both query and indexName are required');
  }

  try {
    const response = await client.search({
      index: indexName,
      body: {
        query: {
          nested: {
            path: 'files',  // 指定嵌套路径
            query: {
              match: {
                'files.text': query  // 搜索的内容
              }
            }
          }
        }
      }
  });

  // 保存查询日志到 Elasticsearch
  const logEntry = {
    user_id: req.user.userId,
    query: query,
    search_time: new Date(),
    suggest: query
  };

  // 将日志存储到 'query_logs' 索引
  await client.index({
    index: 'query_logs',
    document: logEntry
  });

  const urlsToUpdate = response.hits.hits.map(hit => hit._source.url);
  const urlToTitleMap = new Map();
  for (const hit of response.hits.hits) {
    urlToTitleMap.set(hit._source.url, hit._source.title); // 假设 response.hits.hits 包含 title 信息
  }

    let docId;
    const userActivityDoc = await client.search({
        index: 'user_logs',
        query: {
            term: { user_id: req.user.userId }
        }
    });
    if (userActivityDoc.hits.hits.length > 0) {
        docId = userActivityDoc.hits.hits[0]._id;
    } else {
        await client.index({
            index: 'user_logs',
            id: req.user.userId, // 使用 user_id 作为文档 ID
            document: {
                user_id: req.user.userId,
                page_activities: []
            }
        });
        docId = req.user.userId; // 直接使用 user_id 作为 docId
    }

    // 获取已存在的 URL 记录
    const existingActivityResponse = await client.search({
      index: 'user_logs',
      query: {
        bool: {
          must: [
            { term: { user_id: req.user.userId } }
          ]
        }
      },
      _source: ["page_activities.url"] // 只获取必要的字段
    });

    const existingUrls = new Set(
      existingActivityResponse.hits.hits.flatMap(hit => 
        hit._source.page_activities?.map(activity => activity.url) || [] // 如果 page_activities 为空或不存在，返回空数组
      )
    );
    
    const urlsToAdd = urlsToUpdate.filter(url => !existingUrls.has(url)); // 找出需要新增的 URL
    const urlsToUpdateExisting = urlsToUpdate.filter(url => existingUrls.has(url)); // 更新已存在的 URL 的 query_count
    // console.log(urlsToUpdateExisting);
    // console.log(urlsToAdd);

    const { _source } = await client.get({ index: 'user_logs', id: docId });
    //  复制现有 page_activities 数组，避免直接修改原始数据
    let updatedPageActivities = _source.page_activities ? [..._source.page_activities] : [];
    // 更新现有 URL 的查询计数
    for (const item of updatedPageActivities) {
      for (const urlToUpdate of urlsToUpdateExisting) {
        if (item.url === urlToUpdate) {
          item.query_count++;
          break;
        }
      }
    }
    // 添加新的 URL
    for (const urlToAdd of urlsToAdd) {
      const found = updatedPageActivities.some(item => item.url === urlToAdd);
      if (!found) {
        const title = urlToTitleMap.get(urlToAdd); // 获取对应的 title
        updatedPageActivities.push({
          url: urlToAdd,
          title: title,
          query_count: 1,
          click_count: 0,
        });
      }
    }

    // 使用 doc 更新文档
    await client.update({
      index: 'user_logs',
      id: docId,
      doc: {
        page_activities: updatedPageActivities // 更新后的数组
      },
      refresh: true, // 可选：立即刷新索引以使更改可见
    });

    console.log(updatedPageActivities)

    console.log(response.hits.hits)

    res.json({ results: response.hits.hits });

  } catch (error) {
    console.error('Error occurred:', error);  // 打印错误信息，方便调试
    res.status(500).json({
      error: 'Failed to perform search',
      details: error.meta ? error.meta.body : 'Unknown error occurred',
    });
  }
});

// 统计点击次数
app.get('/click', authenticateToken, async (req, res) => {
  const { url, title } = req.query;

  if (!url || !title) {
    return res.status(400).send('Both url and title are required');
  }

  try {  
      let docId;
      const userActivityDoc = await client.search({
          index: 'user_logs',
          query: {
              term: { user_id: req.user.userId }
          }
      });
      if (userActivityDoc.hits.hits.length > 0) {
          docId = userActivityDoc.hits.hits[0]._id;
      } else {
          await client.index({
              index: 'user_logs',
              id: req.user.userId, // 使用 user_id 作为文档 ID
              document: {
                  user_id: req.user.userId,
                  page_activities: []
              }
          });
          docId = req.user.userId; // 直接使用 user_id 作为 docId
      }
  
      // 获取已存在的 URL 记录
      const existingActivityResponse = await client.search({
        index: 'user_logs',
        query: {
          bool: {
            must: [
              { term: { user_id: req.user.userId } }
            ]
          }
        },
        _source: ["page_activities.url"] // 只获取必要的字段
      });
  
      const existingUrls = new Set(
        existingActivityResponse.hits.hits.flatMap(hit => 
          hit._source.page_activities?.map(activity => activity.url) || [] // 如果 page_activities 为空或不存在，返回空数组
        )
      );

      const { _source } = await client.get({ index: 'user_logs', id: docId });
      //  复制现有 page_activities 数组，避免直接修改原始数据
      let updatedPageActivities = _source.page_activities ? [..._source.page_activities] : [];

      function checkUrlStatus(url, existingUrls) {
        return existingUrls.has(url) ? 'update' : 'add';
      }
      
      const status = checkUrlStatus(url, existingUrls);
      if (status === 'update') {
          // 处理更新逻辑
        for (const item of updatedPageActivities) {
          if (item.url === url) {
            item.click_count++;
            break;
          }
        }
      } else {
        // 处理新增逻辑
        updatedPageActivities.push({
          url: url,
          title: title,
          query_count: 0,
          click_count: 1,
        });
      }
  
      // 使用 doc 更新文档
      const response = await client.update({
        index: 'user_logs',
        id: docId,
        doc: {
          page_activities: updatedPageActivities // 更新后的数组
        },
        refresh: true, // 可选：立即刷新索引以使更改可见
      });
  
      // console.log(updatedPageActivities)

    res.json({ results: response });
    
  } catch (error) {
    console.error('Error occurred in click:', error);  // 打印错误信息，方便调试
    res.status(500).json({
      error: 'Failed to perform click',
      details: error.meta ? error.meta.body : 'Unknown error occurred',
    });
  }
});

// Fetch search history
app.get('/search-history', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.userId;  // 从验证的用户信息中获取 userId
    const response = await client.search({
      index: 'query_logs',
      body: {
        query: {
          bool: {
            must: [
              { match_all: {} },  // 你可以保留 match_all 查询所有记录
            ],
            filter: [
              { term: { user_id: userId } }  // 只查询当前用户的记录
            ]
          }
        },
        size: 10,  // 限制返回的记录数（例如返回最新的 10 条）
        sort: [
          { search_time: { order: "desc" } }  // 按搜索时间降序排序，最近的记录排在前面
        ]
      }
    });
    const history = response.hits.hits.map(hit => ({
      query: hit._source.query,
       // Add other fields from the logs as needed 
    }));
    res.json(history);
  } catch (error) {
    console.error("Error fetching history:", error);
    res.status(500).send("Error fetching history");
  }
});

// Clear search history
app.delete('/clear-history', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.userId;  // 从已验证的用户信息中获取 userId
    await client.deleteByQuery({
      index: 'query_logs',
      body: {
        query: {
          bool: {
            must: [
              { match_all: {} }  // 保持 match_all 来确保查询所有记录
            ],
            filter: [
              { term: { user_id: userId } }  // 只删除当前用户的记录
            ]
          }
        }
      }
    });
    res.status(200).send("History cleared"); // Send success response
  } catch (error) {
    console.error("Error clearing history:", error);
    res.status(500).send("Error clearing history");
  }
});


// 后端接口: 获取搜索建议
app.get('/search-suggestions', authenticateToken, async (req, res) => {
  const query = req.query.query; // 获取前端传来的查询词
  const userId = req.user.userId;  // 从验证的用户信息中获取 userId

  try {
    // 第一步：获取用户文档
    const getUserQuery = (userId) => {
      return {
        query: {
          term: {
            user_id: userId
          }
        },
        _source: ["page_activities"],
        size: 1  // 只需要获取一个用户的文档
      };
    };

    const userResponse = await client.search({
      index: 'user_logs',
      body: getUserQuery(userId)
    });

    // 获取用户的 page_activities
    if(userResponse.hits.hits.length > 0) {
    const pageActivities = userResponse.hits.hits[0]._source.page_activities;

    const matchedActivities = pageActivities.filter(activity => 
        activity.title.toLowerCase().startsWith(query.toLowerCase())
      );

    // 按照 query_count 和 click_count 排序
    const sortedActivities = matchedActivities.sort((a, b) => {
      if (a.query_count !== b.query_count) {
        return b.click_count - a.click_count; // 首先按 click_count 降序
      }
      return b.query_count - a.query_count; // 其次按 query_count 降序
    });

    // 返回前5个结果
    const results = sortedActivities.slice(0, 5);
    console.log(results);
    const titles = results.map(activity => activity.title);
    // console.log(titles);
    res.json(titles);
  }
    
  } catch (error) {
    console.error("Error fetching suggestions:", error);
    res.status(500).send("Error fetching search suggestions");
  }
});

// 启动服务器
app.listen(port, () => {
  console.log(`Web server running at http://localhost:${port}`);
});

    // const response = await client.search({
    //   index: 'query_logs',  // 搜索记录的索引
    //   body: {
    //     suggest: {
    //       suggestions: {  // 搜索建议的 key
    //         text: query,  // 使用用户输入的查询词进行搜索
    //         completion: {
    //           field: 'suggest',  // 自动完成功能字段
    //           size: 5,  // 返回最多 5 个建议
    //           skip_duplicates: true,  // 跳过重复的建议
    //           fuzzy: {
    //             fuzziness: 'AUTO'  // 启用模糊查询，容忍拼写错误
    //           }
    //         }
    //       }
    //     },
    //     query: {
    //       bool: {
    //         filter: [
    //           { term: { user_id: userId } }  // 过滤出当前用户的记录
    //         ]
    //       }
    //     }
    //   }
    // });

    // // 提取建议并返回
    // const suggestions = response.suggest.suggestions[0].options.map(option => option.text);
    // res.json(suggestions);


// // 获取所有网页数据
// app.get('/getAllPages', async (req, res) => {
//   try {
//     const response = await client.search({
//       index: 'news',  // 指定查询的索引
//       body: {
//         query: {
//           match_all: {}  // 查询所有文档
//         },
//         size: 10000  // 限制返回的最大结果数量，视需要可以调整
//       }
//     });

//     // 返回查询结果
//     // console.log(response.hits.hits);
//     const pages = response.hits.hits.map(hit => hit._source.anchors);
//     // const pages = response.hits.hits.map(hit => hit._source);
//     res.json({ pages });

//   } catch (error) {
//     console.error('Error fetching pages:', error);
//     res.status(500).json({ error: 'Failed to fetch pages' });
//   }
// });

// // 获取所有网页数据
// async function fetchAllPages() {
//   try {
//     const response = await fetch('http://localhost:3000/getAllPages');
//     const data = await response.json();
//     console.log('All pages:', data.pages.length);

//     // 处理数据，例如将数据渲染到页面上
//     // 你可以根据需要处理数据并显示它们
//   } catch (error) {
//     console.error('Error fetching all pages:', error);
//   }
// }

// fetchAllPages();
