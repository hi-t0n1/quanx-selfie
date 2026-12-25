/*
 * 虎扑去广告 · Quantumult X 响应体改写脚本
 * ------------------------------------------------------------------
 * 来源：Surge 模块「虎扑去广告·纯净版」(author LHC) 的 [Body Rewrite] 段
 *      原模块用的是 Surge 私有的 http-response-jq，Quantumult X 无 jq 能力，
 *      故把 14 条 jq 表达式逐条翻译为 JS，逻辑与原模块一一对应。
 * 用法：Quantumult X 配置 [rewrite_local] 用 script-response-body 指向本文件，
 *      并把 5 个接口域名写入 [mitm] hostname（模块里已写好）。
 * 兼容：脚本只用 $request / $response / $done 通用能力，
 *      Quantumult X 与 Surge 5 的 script-response-body 均可运行。
 */

(function () {
  "use strict";

  var url = (typeof $request !== "undefined" && $request.url) || "";
  var raw = (typeof $response !== "undefined" && $response.body) || "";

  function isObj(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }
  function asArr(v) {
    return Array.isArray(v) ? v : null;
  }
  function str(v) {
    return typeof v === "string" ? v : "";
  }
  function has(hay, needle) {
    return str(hay).indexOf(needle) !== -1; // 对应 jq 的字符串 contains
  }

  var DROP_SLOT = ["电竞工坊", "冠军经理", "足球游戏", "AI工坊", "NBA游戏"];
  var DROP_TAB = ["live_lottery", "live_insight", "live_odds", "live_game"];
  var DROP_CARD = ["advertisement", "multiIcon", "subscribe"];

  // jq: .result.ad_poster |= (.is_ad = 0)。原值为对象时置 0；为数组时对每个元素置 0（防御性写法）
  function flagOff(parent, key) {
    var v = parent[key];
    if (isObj(v)) {
      v.is_ad = 0;
    } else if (Array.isArray(v)) {
      for (var i = 0; i < v.length; i++) if (isObj(v[i])) v[i].is_ad = 0;
    }
  }

  var RULES = [
    // 1. 开屏 / 插屏 / 批量广告位
    {
      re: /^https?:\/\/goblin\.hupu\.com\/.*interfaceAd\/getOther/,
      run: function (o) {
        o.ads = [];
        o.ad_code = -41;
      }
    },
    // 2. 激励免广告弹窗
    {
      re: /^https?:\/\/goblin\.hupu\.com\/.*reward-free-ad\/popup/,
      run: function (o) {
        if (isObj(o.data)) {
          o.data.showPopup = false;
          o.data.adpid = 0;
          o.data.hours = 0;
        }
      }
    },
    // 3. 推荐信息流广告位
    {
      re: /^https?:\/\/bbs\.mobileapi\.hupu\.com\/.*bbsallapi\/recommend\/v2\/getRecommendList/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        r.ad_flow = [];
        flagOff(r, "ad_poster");
        flagOff(r, "ad_inside_pop");
      }
    },
    // 4. 帖子列表 / 专区广场 / 关注：保持 null，替换成 [] 会导致 App 解码失败
    {
      re: /^https?:\/\/bbs\.mobileapi\.hupu\.com\/.*topics\/getTopicThreads/,
      run: function (o) {
        if (isObj(o.data)) o.data.ad_flow = null;
      }
    },
    // 5. 所有专区顶部运营横幅（含超迷足球游戏推广）
    {
      re: /^https?:\/\/bbs\.mobileapi\.hupu\.com\/.*topics\/[0-9]+(\?|$)/,
      run: function (o) {
        if (isObj(o.data)) {
          o.data.topicResources = [];
          o.data.operatingBanner = null;
        }
        if (Object.prototype.hasOwnProperty.call(o, "operatingBanner")) o.operatingBanner = null;
      }
    },
    // 6. 「我的」应用九宫格：清空游戏 / 达人 / 活动列表
    {
      re: /^https?:\/\/fairy\.mobileapi\.hupu\.com\/gallery\/getmod2/,
      run: function (o) {
        var d = o.data;
        if (!isObj(d)) return;
        if (isObj(d.game_mod)) d.game_mod.game_list = [];
        if (isObj(d.mang_mod)) d.mang_mod.expert_list = [];
        if (isObj(d.zaowu_mod)) d.zaowu_mod.play_list = [];
      }
    },
    // 7. 「我的」页：删除广告卡、推广九宫格、订阅容器卡片
    {
      re: /^https?:\/\/bbs\.mobileapi\.hupu\.com\/.*bbsallapi\/lego\/data/,
      run: function (o) {
        var d = o.data;
        if (!isObj(d)) return;
        var cards = asArr(d.cards);
        if (!cards) return;
        d.cards = cards.filter(function (c) {
          return !(isObj(c) && DROP_CARD.indexOf(c.code) !== -1);
        });
      }
    },
    // 8. 评分插眼 / 播客订阅：删除整个字段
    {
      re: /^https?:\/\/games\.mobileapi\.hupu\.com\/.*bplcommentapi\/bpl\/user\/score\/userspace\/score\/v2\/detail/,
      run: function (o) {
        if (isObj(o.data)) delete o.data.subscribeModuleList;
      }
    },
    // 9. 新闻流「AI工坊」伪装帖：按来源标注与跳转特征过滤，保留正常新闻
    {
      re: /^https?:\/\/games\.mobileapi\.hupu\.com\/.*basketballapi\/news\/(recommendNewsCommonList|newsCommonList)/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        var list = asArr(r.newsCommonItems);
        if (!list) return;
        r.newsCommonItems = list.filter(function (it) {
          var d = isObj(it) && isObj(it.data) ? it.data : {};
          var desc = isObj(d.newsDescribeInfo) ? d.newsDescribeInfo.describeInfo : "";
          if (str(desc) === "AI工坊") return false;
          if (has(d.linkUrl, "activity-static.hupu.com/shaper")) return false;
          if (has(d.newsContentLabel, "drj_aigame_id")) return false;
          return true;
        });
      }
    },
    // 10. 比赛详情页 tab：删除预测/情报/指数/游戏及 live_custom_ 自定义 tab，并修正默认 tab
    {
      re: /^https?:\/\/match-api\.hupu\.com\/.*matchallapi\/liveTabList/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        var list = asArr(r.categoryList);
        if (list) {
          r.categoryList = list.filter(function (c) {
            var id = str(isObj(c) ? c.categoryId : "");
            return DROP_TAB.indexOf(id) === -1 && id.indexOf("live_custom_") !== 0;
          });
        }
        var def = str(r.defaultCategoryId);
        if (DROP_TAB.indexOf(def) !== -1 || def.indexOf("live_custom_") === 0) {
          var first = asArr(r.categoryList) ? asArr(r.categoryList)[0] : null;
          r.defaultCategoryId = isObj(first) && first.categoryId !== undefined ? first.categoryId : null;
        }
      }
    },
    // 11. 首页频道图标运营位：清空 match 运营位、删 prominentSlot 游戏入口、「主队」排到「数据/积分榜」前
    {
      re: /^https?:\/\/games\.mobileapi\.hupu\.com\/.*bplbffapi\/device\/v1\/nav\/content/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        var comps = asArr(r.components);
        if (!comps) return;

        function rank(t) {
          if (t === "赛程") return 0;
          if (t === "主队") return 1;
          if (t === "数据" || t === "积分榜") return 2;
          return 10;
        }

        r.components = comps.map(function (c) {
          if (!isObj(c)) return c;
          if (c.code === "match" && isObj(c.data) && Array.isArray(c.data.eventInfo)) {
            c.data.eventInfo = c.data.eventInfo.filter(function (e) {
              return !(isObj(e) && /shaper|activity-static/.test(str(e.jumpLink)));
            });
            return c;
          }
          if (c.code === "prominentSlot" && isObj(c.data) && Array.isArray(c.data.configs)) {
            var kept = c.data.configs.filter(function (x) {
              return !(isObj(x) && DROP_SLOT.indexOf(x.title) !== -1);
            });
            // 稳定排序（与 jq sort_by 一致）：把顺序值与原始下标一起排
            var tagged = kept.map(function (x, i) {
              return [rank(str(isObj(x) ? x.title : "")), i, x];
            });
            tagged.sort(function (a, b) {
              return a[0] - b[0] || a[1] - b[1];
            });
            c.data.configs = tagged.map(function (t) {
              return t[2];
            });
            return c;
          }
          return c;
        });
      }
    },
    // 12. 搜索栏提示词「大家都在搜：xxx」：清空列表与 banner
    {
      re: /^https?:\/\/games\.mobileapi\.hupu\.com\/.*search\/v2\/hintkeylist/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        r.list = [];
        r.banner = null;
      }
    },
    // 13. 搜索页榜单（影视榜/游戏榜/动漫榜等）：清空 ratingItems
    {
      re: /^https?:\/\/bbs\.mobileapi\.hupu\.com\/.*bbsrankapi\/bff\/v1\/rating\/list/,
      run: function (o) {
        if (isObj(o.data)) o.data.ratingItems = [];
      }
    },
    // 14. 首页推荐流「AI工坊」游戏帖（type=aigameforge）
    {
      re: /^https?:\/\/games\.mobileapi\.hupu\.com\/.*buffer\/hotList/,
      run: function (o) {
        var r = o.result;
        if (!isObj(r)) return;
        var list = asArr(r.data);
        if (!list) return;
        r.data = list.filter(function (it) {
          if (!isObj(it)) return true;
          if (it.type === "aigameforge") return false;
          if (isObj(it.data) && it.data.type === "aigameforge") return false;
          if (str(it.xid).indexOf("aigameforge") === 0) return false;
          return true;
        });
      }
    }
  ];

  function finish(payload) {
    if (typeof $done === "function") $done(payload || {});
  }

  var obj = null;
  if (typeof raw === "string") {
    if (raw.length) {
      try {
        obj = JSON.parse(raw);
      } catch (e) {
        obj = null;
      }
    }
  } else if (raw && typeof raw === "object") {
    obj = raw;
  }
  if (!obj) {
    finish({});
    return;
  }

  var hit = null;
  for (var i = 0; i < RULES.length; i++) {
    if (RULES[i].re.test(url)) {
      hit = RULES[i];
      break;
    }
  }
  if (!hit) {
    finish({});
    return;
  }

  try {
    hit.run(obj);
  } catch (e2) {
    finish({}); // 改写失败就原样放行，避免白屏
    return;
  }
  finish({ body: JSON.stringify(obj) });
})();
