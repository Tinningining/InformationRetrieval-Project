// create.js
const { Client } = require('@elastic/elasticsearch');
const client = new Client({ node: 'http://localhost:9200' });

async function createIndex_url(indexName) {
    const exists = await client.indices.exists({ index: indexName });
    console.log(exists);
    if (!exists) {
        await client.indices.create({
            index: indexName,
            body: {
                settings: { // 添加 settings 块
                    analysis: {
                        analyzer: {
                            ik_max_word_with_stopwords: {  // 自定义分析器名称
                                type: "ik_max_word",
                                stopwords: "_chinese_",
                                ext_stopwords: ["我们","的"],  // 添加自定义停用词，包括 "我们"
                                // stopwords: ["的", "了", "和", "是", "在", "我", "你", "他", "她", "它", "我们", "你们", "他们", "她们", "它们"] //  你的停用词列表或 "_chinese_"
                            },
                            ik_smart_with_stopwords: { // 添加 ik_smart with stopwords
                                type: "ik_smart",
                                stopwords: "_chinese_",
                                ext_stopwords: ["我们","的"],  // 添加自定义停用词，包括 "我们"
                                // stopwords: ["的", "了", "和", "是", "在", "我", "你", "他", "她", "它", "我们", "你们", "他们", "她们", "它们"] //  你的停用词列表或 "_chinese_"
                            },
                        }
                    }
                },
                mappings: {
                    properties: {
                        title: {
                            type: 'text',
                            analyzer: 'ik_max_word_with_stopwords', // 使用新的分析器
                            search_analyzer: 'ik_smart_with_stopwords',
                            // fields: {
                            //     raw: { 
                            //         type: "keyword" 
                            //     },
                            //     analyzed: { 
                            //         type: "text",
                            //         analyzer: "ik_smart_with_stopwords"
                            //     }
                        },
                        snapshotId: {
                            type: 'keyword'
                        },
                        url: {
                            type: 'keyword'
                        },
                        files: {
                            type: 'nested',
                            properties: {
                                text: {
                                    type: 'text',
                                    analyzer: 'ik_max_word_with_stopwords', // 使用新的分析器
                                    search_analyzer: 'ik_smart_with_stopwords',
                                },
                                url: {
                                    type: 'keyword'
                                }
                            }
                        },
                        anchors: {
                            type: 'nested',
                            properties: {
                                text: {
                                    type: 'text',
                                    analyzer: 'ik_max_word_with_stopwords', // 使用新的分析器
                                    search_analyzer: 'ik_smart_with_stopwords',
                                },
                                url: {
                                    type: 'keyword'
                                }
                            }
                        },
                        content: {
                            type: 'text',
                            analyzer: 'ik_max_word_with_stopwords', // 使用新的分析器
                            search_analyzer: 'ik_smart_with_stopwords',
                        },
                        pagerank: {
                            type: "float" // 或 "double"，取决于你的 pagerank 值的精度
                        },
                    }
                }
            }
        });
        console.log(`Index '${indexName}' created.`);
    } else {
        console.log(`Index '${indexName}' already exists.`);
    }
}

async function createIndex_history(indexName) {
    const exists = await client.indices.exists({ index: indexName });
    console.log(exists);
    if (!exists) {
        await client.indices.create({
            index: indexName,
            body: {
                settings: { // 添加 settings 块
                    analysis: {
                        analyzer: {
                            ik_max_word_with_stopwords: {  // 自定义分析器名称
                                type: "ik_max_word",
                                stopwords: "_chinese_",
                                ext_stopwords: ["我们","的"],  // 添加自定义停用词，包括 "我们"
                                // stopwords: ["的", "了", "和", "是", "在", "我", "你", "他", "她", "它", "我们", "你们", "他们", "她们", "它们"] //  你的停用词列表或 "_chinese_"
                            },
                            ik_smart_with_stopwords: { // 添加 ik_smart with stopwords
                                type: "ik_smart",
                                stopwords: "_chinese_",
                                ext_stopwords: ["我们","的"],  // 添加自定义停用词，包括 "我们"
                                // stopwords: ["的", "了", "和", "是", "在", "我", "你", "他", "她", "它", "我们", "你们", "他们", "她们", "它们"] //  你的停用词列表或 "_chinese_"
                            },
                            // filter: {   // 自定义tokenizer filter
                            //     py: {  // 过滤器名称
                            //         type: "pinyin", // 过滤器类型，这里是pinyin
                            //         keep_full_pinyin: false,
                            //         keep_joined_full_pinyin: true,
                            //         keep_original: true,
                            //         limit_first_letter_length: 16,
                            //         remove_duplicated_term: true,
                            //         none_chinese_pinyin_tokenize: false
                            //     }
                            // },
                            // text_anlyzer: {
                            //     tokenizer: "ik_max_word_with_stopwords",
                            //     filter: "py"
                            // },
                        }
                    }
                },
                mappings: {
                    properties: {
                        user_id: {
                            type: "keyword"
                        },
                        query: {
                            type: "text"
                        },
                        search_time: {
                            type: "date"
                        },
                        suggest: {
                            type: "completion",
                            // analyzer: "text_anlyzer" // 使用简单的分词器，根据需要调整
                        }
                    }
                }
            }
        });
        console.log(`Index '${indexName}' created.`);
    } else {
        console.log(`Index '${indexName}' already exists.`);
    }
}

async function createIndex_log(indexName) {
    const exists = await client.indices.exists({ index: indexName });
    console.log(exists);
    if (!exists) {
        await client.indices.create({
            index: indexName,
            body: {
                mappings: {
                    properties: {
                        user_id: {
                            type: "keyword"
                        },
                        page_activities: {
                            type: "nested",  // 嵌套字段，记录用户查询时返回的页面信息
                            properties: {
                                url: {
                                    type: "keyword"  // 页面URL，使用keyword类型，不需要分析
                                },
                                title: {
                                    type: "text",
                                },
                                click_count: {
                                    type: "integer"  // 点击次数，使用integer类型
                                },
                                query_count: {
                                    type: "integer"  // 点击次数，使用integer类型
                                }
                                
                            }
                        }
                    }
                }
            }
        });
        console.log(`Index '${indexName}' created.`);
    } else {
        console.log(`Index '${indexName}' already exists.`);
    }
}

indexName1 = 'news';
createIndex_url(indexName1);

indexName2 = 'query_logs';
createIndex_history(indexName2);

indexName3 = 'user_logs';
createIndex_log(indexName3);