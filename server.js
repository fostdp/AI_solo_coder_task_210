const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const db = new sqlite3.Database('./stock_game.db');

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    cash REAL DEFAULT 100000,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS stocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT UNIQUE,
    name TEXT,
    base_price REAL,
    current_price REAL,
    volatility REAL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS holdings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER,
    stock_id INTEGER,
    quantity INTEGER,
    avg_price REAL,
    FOREIGN KEY (player_id) REFERENCES players(id),
    FOREIGN KEY (stock_id) REFERENCES stocks(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER,
    stock_id INTEGER,
    type TEXT,
    quantity INTEGER,
    price REAL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (player_id) REFERENCES players(id),
    FOREIGN KEY (stock_id) REFERENCES stocks(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS daily_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER,
    total_value REAL,
    date DATE,
    FOREIGN KEY (player_id) REFERENCES players(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS watchlist_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER,
    name TEXT,
    color TEXT DEFAULT '#4fc3f7',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (player_id) REFERENCES players(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS watchlist_stocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER,
    stock_id INTEGER,
    FOREIGN KEY (group_id) REFERENCES watchlist_groups(id),
    FOREIGN KEY (stock_id) REFERENCES stocks(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS conditional_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER,
    stock_id INTEGER,
    type TEXT,
    condition_type TEXT,
    target_price REAL,
    quantity INTEGER,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    triggered_at DATETIME,
    FOREIGN KEY (player_id) REFERENCES players(id),
    FOREIGN KEY (stock_id) REFERENCES stocks(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE,
    name TEXT,
    owner_id INTEGER,
    start_time DATETIME,
    end_time DATETIME,
    initial_cash REAL DEFAULT 100000,
    is_active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (owner_id) REFERENCES players(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS room_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER,
    player_id INTEGER,
    room_cash REAL,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (player_id) REFERENCES players(id)
  )`);

  const stmt = db.prepare("INSERT OR IGNORE INTO stocks (symbol, name, base_price, current_price, volatility) VALUES (?, ?, ?, ?, ?)");
  const defaultStocks = [
    ['TECH', '科技创新', 100, 100, 0.05],
    ['FOOD', '食品消费', 50, 50, 0.03],
    ['ENER', '能源动力', 80, 80, 0.06],
    ['BANK', '金融银行', 60, 60, 0.02],
    ['MEDI', '医药健康', 120, 120, 0.04],
    ['AUTO', '汽车制造', 70, 70, 0.055]
  ];
  defaultStocks.forEach(stock => stmt.run(...stock));
  stmt.finalize();
});

const newsEvents = [
  { title: '科技板块利好', impact: { 'TECH': 0.1 }, positive: true },
  { title: '科技创新政策发布', impact: { 'TECH': 0.15 }, positive: true },
  { title: '食品安全问题', impact: { 'FOOD': -0.12 }, positive: false },
  { title: '能源价格上涨', impact: { 'ENER': 0.18 }, positive: true },
  { title: '国际能源危机', impact: { 'ENER': -0.2 }, positive: false },
  { title: '银行降息', impact: { 'BANK': -0.08 }, positive: false },
  { title: '医药审批加速', impact: { 'MEDI': 0.12 }, positive: true },
  { title: '汽车销量创新高', impact: { 'AUTO': 0.14 }, positive: true },
  { title: '芯片短缺影响', impact: { 'AUTO': -0.16 }, positive: false },
  { title: '央行降准', impact: { 'BANK': 0.1, 'TECH': 0.08 }, positive: true }
];

let gameState = {
  stocks: {},
  priceHistory: {},
  currentPlayer: null,
  day: 1
};

const tradeLocks = new Map();
const lastSettlementDate = null;

function acquireTradeLock(playerId) {
  if (tradeLocks.has(playerId)) {
    return false;
  }
  tradeLocks.set(playerId, true);
  return true;
}

function releaseTradeLock(playerId) {
  tradeLocks.delete(playerId);
}

function getTodayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

db.all("SELECT * FROM stocks", (err, rows) => {
  if (!err) {
    rows.forEach(stock => {
      gameState.stocks[stock.symbol] = { ...stock };
      gameState.priceHistory[stock.symbol] = [{
        time: Date.now(),
        open: stock.current_price,
        high: stock.current_price,
        low: stock.current_price,
        close: stock.current_price
      }];
    });
  }
});

function generatePriceChange(currentPrice, volatility) {
  const safeVolatility = Math.min(volatility, 0.1);
  const change = (Math.random() - 0.5) * 2 * safeVolatility * currentPrice;
  const newPrice = currentPrice + change;
  return Math.max(Math.round(newPrice * 100) / 100, 1.0);
}

function checkAndExecuteConditionalOrders() {
  db.all(`SELECT co.*, s.symbol, s.name as stock_name, s.current_price, p.name as player_name
          FROM conditional_orders co
          JOIN stocks s ON co.stock_id = s.id
          JOIN players p ON co.player_id = p.id
          WHERE co.status = 'pending'`, (err, orders) => {
    if (err) return;
    
    orders.forEach(order => {
      let shouldTrigger = false;
      
      if (order.condition_type === 'take_profit') {
        shouldTrigger = order.current_price >= order.target_price;
      } else if (order.condition_type === 'stop_loss') {
        shouldTrigger = order.current_price <= order.target_price;
      }
      
      if (shouldTrigger) {
        executeTriggeredOrder(order);
      }
    });
  });
}

function executeTriggeredOrder(order) {
  if (!acquireTradeLock(order.player_id)) return;
  
  const total = order.current_price * order.quantity;
  
  db.serialize(() => {
    db.run('BEGIN TRANSACTION');
    
    if (order.type === 'buy') {
      db.get("SELECT cash FROM players WHERE id = ?", [order.player_id], (err, player) => {
        if (err || !player || player.cash < total) {
          db.run('ROLLBACK');
          releaseTradeLock(order.player_id);
          db.run("UPDATE conditional_orders SET status = 'failed' WHERE id = ?", [order.id]);
          return;
        }
        
        db.run("UPDATE players SET cash = cash - ? WHERE id = ?", [total, order.player_id]);
        
        db.get("SELECT * FROM holdings WHERE player_id = ? AND stock_id = ?", [order.player_id, order.stock_id], (err, holding) => {
          if (holding) {
            const newQuantity = holding.quantity + order.quantity;
            const newAvg = (holding.avg_price * holding.quantity + total) / newQuantity;
            db.run("UPDATE holdings SET quantity = ?, avg_price = ? WHERE id = ?", 
                   [newQuantity, Math.round(newAvg * 100) / 100, holding.id]);
          } else {
            db.run("INSERT INTO holdings (player_id, stock_id, quantity, avg_price) VALUES (?, ?, ?, ?)",
                   [order.player_id, order.stock_id, order.quantity, order.current_price]);
          }
          
          db.run("INSERT INTO trades (player_id, stock_id, type, quantity, price) VALUES (?, ?, ?, ?, ?)",
                 [order.player_id, order.stock_id, 'buy', order.quantity, order.current_price]);
          
          db.run("UPDATE conditional_orders SET status = 'triggered', triggered_at = CURRENT_TIMESTAMP WHERE id = ?", [order.id]);
          
          db.run('COMMIT', (err) => {
            releaseTradeLock(order.player_id);
            if (!err) {
              broadcast({ type: 'order_triggered', data: { order, playerName: order.player_name } });
            }
          });
        });
      });
    } else {
      db.get("SELECT * FROM holdings WHERE player_id = ? AND stock_id = ?", [order.player_id, order.stock_id], (err, holding) => {
        if (err || !holding || holding.quantity < order.quantity) {
          db.run('ROLLBACK');
          releaseTradeLock(order.player_id);
          db.run("UPDATE conditional_orders SET status = 'failed' WHERE id = ?", [order.id]);
          return;
        }
        
        db.run("UPDATE players SET cash = cash + ? WHERE id = ?", [total, order.player_id]);
        
        const newQuantity = holding.quantity - order.quantity;
        if (newQuantity === 0) {
          db.run("DELETE FROM holdings WHERE id = ?", [holding.id]);
        } else {
          db.run("UPDATE holdings SET quantity = ? WHERE id = ?", [newQuantity, holding.id]);
        }
        
        db.run("INSERT INTO trades (player_id, stock_id, type, quantity, price) VALUES (?, ?, ?, ?, ?)",
               [order.player_id, order.stock_id, 'sell', order.quantity, order.current_price]);
        
        db.run("UPDATE conditional_orders SET status = 'triggered', triggered_at = CURRENT_TIMESTAMP WHERE id = ?", [order.id]);
        
        db.run('COMMIT', (err) => {
          releaseTradeLock(order.player_id);
          if (!err) {
            broadcast({ type: 'order_triggered', data: { order, playerName: order.player_name } });
          }
        });
      });
    }
  });
}

function updateStockPrices() {
  Object.keys(gameState.stocks).forEach(symbol => {
    const stock = gameState.stocks[symbol];
    const newPrice = generatePriceChange(stock.current_price, stock.volatility);
    stock.current_price = Math.round(newPrice * 100) / 100;
    
    const lastCandle = gameState.priceHistory[symbol][gameState.priceHistory[symbol].length - 1];
    const now = Date.now();
    
    if (now - lastCandle.time > 5000) {
      gameState.priceHistory[symbol].push({
        time: now,
        open: lastCandle.close,
        high: stock.current_price,
        low: stock.current_price,
        close: stock.current_price
      });
    } else {
      lastCandle.close = stock.current_price;
      lastCandle.high = Math.max(lastCandle.high, stock.current_price);
      lastCandle.low = Math.min(lastCandle.low, stock.current_price);
    }
    
    if (gameState.priceHistory[symbol].length > 100) {
      gameState.priceHistory[symbol].shift();
    }
    
    db.run("UPDATE stocks SET current_price = ? WHERE symbol = ?", [stock.current_price, symbol]);
  });
}

function triggerNews() {
  if (Math.random() < 0.3) {
    const news = newsEvents[Math.floor(Math.random() * newsEvents.length)];
    
    Object.keys(news.impact).forEach(symbol => {
      if (gameState.stocks[symbol]) {
        const stock = gameState.stocks[symbol];
        const impactPercent = Math.min(Math.max(news.impact[symbol], -0.3), 0.3);
        const change = impactPercent * stock.current_price;
        const newPrice = stock.current_price + change;
        stock.current_price = Math.max(Math.round(newPrice * 100) / 100, 1.0);
        db.run("UPDATE stocks SET current_price = ? WHERE symbol = ?", 
               [stock.current_price, symbol]);
      }
    });
    
    broadcast({ type: 'news', data: news });
  }
}

function broadcast(data) {
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(data));
    }
  });
}

setInterval(() => {
  updateStockPrices();
  broadcast({ type: 'prices', data: gameState.stocks });
  triggerNews();
  checkAndExecuteConditionalOrders();
}, 1000);

app.post('/api/register', (req, res) => {
  const { name } = req.body;
  db.run("INSERT OR IGNORE INTO players (name, cash) VALUES (?, ?)", [name, 100000], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    gameState.currentPlayer = name;
    res.json({ success: true, playerId: this.lastID, name, cash: 100000 });
  });
});

app.get('/api/stocks', (req, res) => {
  db.all("SELECT * FROM stocks", (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.get('/api/history/:symbol', (req, res) => {
  const symbol = req.params.symbol;
  res.json(gameState.priceHistory[symbol] || []);
});

app.get('/api/player/:name', (req, res) => {
  const name = req.params.name;
  db.get("SELECT * FROM players WHERE name = ?", [name], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    gameState.currentPlayer = name;
    
    db.all(`SELECT h.*, s.symbol, s.name as stock_name, s.current_price 
            FROM holdings h 
            JOIN stocks s ON h.stock_id = s.id 
            WHERE h.player_id = ?`, [player.id], (err, holdings) => {
      db.all(`SELECT t.*, s.symbol, s.name as stock_name 
              FROM trades t 
              JOIN stocks s ON t.stock_id = s.id 
              WHERE t.player_id = ? 
              ORDER BY t.timestamp DESC 
              LIMIT 20`, [player.id], (err, trades) => {
        res.json({ player, holdings, trades });
      });
    });
  });
});

app.post('/api/trade', (req, res) => {
  const { playerName, symbol, type, quantity } = req.body;
  
  db.get("SELECT * FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    if (!acquireTradeLock(player.id)) {
      return res.status(429).json({ error: '请等待上一笔交易完成' });
    }
    
    try {
      db.get("SELECT * FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
        if (err || !stock) {
          releaseTradeLock(player.id);
          return res.status(404).json({ error: 'Stock not found' });
        }
        
        const price = gameState.stocks[symbol]?.current_price || stock.current_price;
        const total = Math.round(price * quantity * 100) / 100;
        
        db.serialize(() => {
          db.run('BEGIN TRANSACTION');
          
          if (type === 'buy') {
            db.get("SELECT cash FROM players WHERE id = ?", [player.id], (err, currentPlayer) => {
              if (err || !currentPlayer) {
                db.run('ROLLBACK');
                releaseTradeLock(player.id);
                return res.status(500).json({ error: '交易失败' });
              }
              
              if (currentPlayer.cash < total) {
                db.run('ROLLBACK');
                releaseTradeLock(player.id);
                return res.status(400).json({ error: '余额不足' });
              }
              
              db.run("UPDATE players SET cash = cash - ? WHERE id = ?", [total, player.id]);
              
              db.get("SELECT * FROM holdings WHERE player_id = ? AND stock_id = ?", [player.id, stock.id], (err, holding) => {
                if (err) {
                  db.run('ROLLBACK');
                  releaseTradeLock(player.id);
                  return res.status(500).json({ error: '交易失败' });
                }
                
                if (holding) {
                  const newQuantity = holding.quantity + quantity;
                  const newAvg = (holding.avg_price * holding.quantity + total) / newQuantity;
                  db.run("UPDATE holdings SET quantity = ?, avg_price = ? WHERE id = ?", 
                         [newQuantity, Math.round(newAvg * 100) / 100, holding.id]);
                } else {
                  db.run("INSERT INTO holdings (player_id, stock_id, quantity, avg_price) VALUES (?, ?, ?, ?)",
                         [player.id, stock.id, quantity, price]);
                }
                
                db.run("INSERT INTO trades (player_id, stock_id, type, quantity, price) VALUES (?, ?, ?, ?, ?)",
                       [player.id, stock.id, 'buy', quantity, price]);
                
                db.run('COMMIT', (err) => {
                  releaseTradeLock(player.id);
                  if (err) {
                    return res.status(500).json({ error: '交易失败' });
                  }
                  res.json({ success: true, message: `买入 ${quantity} 股 ${symbol} 成功` });
                });
              });
            });
          } else {
            db.get("SELECT * FROM holdings WHERE player_id = ? AND stock_id = ?", [player.id, stock.id], (err, holding) => {
              if (err || !holding || holding.quantity < quantity) {
                db.run('ROLLBACK');
                releaseTradeLock(player.id);
                return res.status(400).json({ error: '持仓不足' });
              }
              
              db.run("UPDATE players SET cash = cash + ? WHERE id = ?", [total, player.id]);
              
              const newQuantity = holding.quantity - quantity;
              if (newQuantity === 0) {
                db.run("DELETE FROM holdings WHERE id = ?", [holding.id]);
              } else {
                db.run("UPDATE holdings SET quantity = ? WHERE id = ?", [newQuantity, holding.id]);
              }
              
              db.run("INSERT INTO trades (player_id, stock_id, type, quantity, price) VALUES (?, ?, ?, ?, ?)",
                     [player.id, stock.id, 'sell', quantity, price]);
              
              db.run('COMMIT', (err) => {
                releaseTradeLock(player.id);
                if (err) {
                  return res.status(500).json({ error: '交易失败' });
                }
                res.json({ success: true, message: `卖出 ${quantity} 股 ${symbol} 成功` });
              });
            });
          }
        });
      });
    } catch (error) {
      releaseTradeLock(player.id);
      res.status(500).json({ error: '交易异常' });
    }
  });
});

function checkAndDoDailySettlement(callback) {
  const today = getTodayString();
  
  if (lastSettlementDate === today) {
    return callback();
  }
  
  db.get("SELECT * FROM daily_records WHERE date = ? LIMIT 1", [today], (err, record) => {
    if (err || record) {
      lastSettlementDate = today;
      return callback();
    }
    
    db.all(`SELECT p.*, 
            SUM(COALESCE(h.quantity * s.current_price, 0)) as stock_value
            FROM players p
            LEFT JOIN holdings h ON p.id = h.player_id
            LEFT JOIN stocks s ON h.stock_id = s.id
            GROUP BY p.id`, (err, players) => {
      if (err) return callback();
      
      const stmt = db.prepare("INSERT INTO daily_records (player_id, total_value, date) VALUES (?, ?, ?)");
      players.forEach(player => {
        const totalValue = player.cash + (player.stock_value || 0);
        stmt.run(player.id, totalValue, today);
      });
      stmt.finalize(() => {
        lastSettlementDate = today;
        callback();
      });
    });
  });
}

app.get('/api/ranking', (req, res) => {
  checkAndDoDailySettlement(() => {
    db.all(`SELECT p.*, 
            SUM(COALESCE(h.quantity * s.current_price, 0)) as stock_value
            FROM players p
            LEFT JOIN holdings h ON p.id = h.player_id
            LEFT JOIN stocks s ON h.stock_id = s.id
            GROUP BY p.id
            ORDER BY (p.cash + stock_value) DESC`, (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      
      const rankings = rows.map(row => ({
        name: row.name,
        cash: row.cash,
        stockValue: row.stock_value || 0,
        totalValue: row.cash + (row.stock_value || 0),
        profit: (row.cash + (row.stock_value || 0)) - 100000,
        profitPercent: ((row.cash + (row.stock_value || 0)) - 100000) / 100000 * 100
      }));
      
      res.json(rankings);
    });
  });
});

app.post('/api/watchlist/group', (req, res) => {
  const { playerName, name, color } = req.body;
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.run("INSERT INTO watchlist_groups (player_id, name, color) VALUES (?, ?, ?)", 
           [player.id, name, color || '#4fc3f7'], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, groupId: this.lastID, name, color });
    });
  });
});

app.get('/api/watchlist/:playerName', (req, res) => {
  const playerName = req.params.playerName;
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.all(`SELECT wg.*, 
            GROUP_CONCAT(ws.stock_id) as stock_ids
            FROM watchlist_groups wg
            LEFT JOIN watchlist_stocks ws ON wg.id = ws.group_id
            WHERE wg.player_id = ?
            GROUP BY wg.id`, [player.id], (err, groups) => {
      if (err) return res.status(500).json({ error: err.message });
      
      groups.forEach(g => {
        g.stock_ids = g.stock_ids ? g.stock_ids.split(',').map(Number) : [];
      });
      
      res.json(groups);
    });
  });
});

app.post('/api/watchlist/stock', (req, res) => {
  const { groupId, symbol } = req.body;
  db.get("SELECT id FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
    if (err || !stock) return res.status(404).json({ error: 'Stock not found' });
    
    db.get("SELECT * FROM watchlist_stocks WHERE group_id = ? AND stock_id = ?", [groupId, stock.id], (err, existing) => {
      if (existing) {
        return res.json({ success: true, message: 'Already in watchlist' });
      }
      
      db.run("INSERT INTO watchlist_stocks (group_id, stock_id) VALUES (?, ?)", [groupId, stock.id], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, id: this.lastID });
      });
    });
  });
});

app.delete('/api/watchlist/stock', (req, res) => {
  const { groupId, symbol } = req.body;
  db.get("SELECT id FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
    if (err || !stock) return res.status(404).json({ error: 'Stock not found' });
    
    db.run("DELETE FROM watchlist_stocks WHERE group_id = ? AND stock_id = ?", [groupId, stock.id], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    });
  });
});

app.delete('/api/watchlist/group/:groupId', (req, res) => {
  const groupId = req.params.groupId;
  db.run("DELETE FROM watchlist_stocks WHERE group_id = ?", [groupId], (err) => {
    if (err) return res.status(500).json({ error: err.message });
    db.run("DELETE FROM watchlist_groups WHERE id = ?", [groupId], (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    });
  });
});

app.post('/api/conditional-order', (req, res) => {
  const { playerName, symbol, type, conditionType, targetPrice, quantity } = req.body;
  
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.get("SELECT id FROM stocks WHERE symbol = ?", [symbol], (err, stock) => {
      if (err || !stock) return res.status(404).json({ error: 'Stock not found' });
      
      db.run(`INSERT INTO conditional_orders (player_id, stock_id, type, condition_type, target_price, quantity) 
              VALUES (?, ?, ?, ?, ?, ?)`, 
             [player.id, stock.id, type, conditionType, targetPrice, quantity], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, orderId: this.lastID });
      });
    });
  });
});

app.get('/api/conditional-orders/:playerName', (req, res) => {
  const playerName = req.params.playerName;
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.all(`SELECT co.*, s.symbol, s.name as stock_name
            FROM conditional_orders co
            JOIN stocks s ON co.stock_id = s.id
            WHERE co.player_id = ?
            ORDER BY co.created_at DESC`, [player.id], (err, orders) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(orders);
    });
  });
});

app.delete('/api/conditional-order/:orderId', (req, res) => {
  const orderId = req.params.orderId;
  db.run("UPDATE conditional_orders SET status = 'cancelled' WHERE id = ?", [orderId], (err) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

function generateRoomCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

app.post('/api/room/create', (req, res) => {
  const { playerName, name, initialCash } = req.body;
  
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    const code = generateRoomCode();
    const cash = initialCash || 100000;
    
    db.run(`INSERT INTO rooms (code, name, owner_id, start_time, initial_cash) 
            VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`, 
           [code, name, player.id, cash], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      
      const roomId = this.lastID;
      db.run("INSERT INTO room_players (room_id, player_id, room_cash) VALUES (?, ?, ?)", 
             [roomId, player.id, cash], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, roomId, code, name, cash });
      });
    });
  });
});

app.post('/api/room/join', (req, res) => {
  const { playerName, code } = req.body;
  
  db.get("SELECT * FROM rooms WHERE code = ? AND is_active = 1", [code], (err, room) => {
    if (err || !room) return res.status(404).json({ error: 'Room not found' });
    
    db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
      if (err || !player) return res.status(404).json({ error: 'Player not found' });
      
      db.get("SELECT * FROM room_players WHERE room_id = ? AND player_id = ?", [room.id, player.id], (err, existing) => {
        if (existing) {
          return res.json({ success: true, room, message: 'Already in room' });
        }
        
        db.run("INSERT INTO room_players (room_id, player_id, room_cash) VALUES (?, ?, ?)", 
               [room.id, player.id, room.initial_cash], (err) => {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ success: true, room });
        });
      });
    });
  });
});

app.get('/api/room/:code/ranking', (req, res) => {
  const code = req.params.code;
  
  db.get("SELECT * FROM rooms WHERE code = ?", [code], (err, room) => {
    if (err || !room) return res.status(404).json({ error: 'Room not found' });
    
    db.all(`SELECT rp.*, p.name,
            p.cash + SUM(COALESCE(h.quantity * s.current_price, 0)) as total_value
            FROM room_players rp
            JOIN players p ON rp.player_id = p.id
            LEFT JOIN holdings h ON p.id = h.player_id
            LEFT JOIN stocks s ON h.stock_id = s.id
            WHERE rp.room_id = ?
            GROUP BY p.id
            ORDER BY total_value DESC`, [room.id], (err, players) => {
      if (err) return res.status(500).json({ error: err.message });
      
      const rankings = players.map(p => ({
        name: p.name,
        totalValue: p.total_value || 0,
        profit: (p.total_value || 0) - room.initial_cash,
        profitPercent: ((p.total_value || 0) - room.initial_cash) / room.initial_cash * 100
      }));
      
      res.json({ room, rankings });
    });
  });
});

app.get('/api/history/:playerName/export', (req, res) => {
  const playerName = req.params.playerName;
  
  db.get("SELECT id FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.all(`SELECT t.*, s.symbol, s.name as stock_name
            FROM trades t
            JOIN stocks s ON t.stock_id = s.id
            WHERE t.player_id = ?
            ORDER BY t.timestamp DESC`, [player.id], (err, trades) => {
      if (err) return res.status(500).json({ error: err.message });
      
      let csv = '时间,类型,股票代码,股票名称,数量,价格,总额\n';
      trades.forEach(t => {
        const total = t.quantity * t.price;
        csv += `${t.timestamp},${t.type},${t.symbol},${t.stock_name},${t.quantity},${t.price.toFixed(2)},${total.toFixed(2)}\n`;
      });
      
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=trade_history_${playerName}.csv`);
      res.send('\ufeff' + csv);
    });
  });
});

app.get('/api/history/:playerName/performance', (req, res) => {
  const playerName = req.params.playerName;
  
  db.get("SELECT * FROM players WHERE name = ?", [playerName], (err, player) => {
    if (err || !player) return res.status(404).json({ error: 'Player not found' });
    
    db.all(`SELECT * FROM daily_records 
            WHERE player_id = ? 
            ORDER BY date`, [player.id], (err, dailyRecords) => {
      db.all(`SELECT COUNT(*) as total_trades, 
              SUM(CASE WHEN type = 'buy' THEN quantity ELSE 0 END) as buy_volume,
              SUM(CASE WHEN type = 'sell' THEN quantity ELSE 0 END) as sell_volume
              FROM trades WHERE player_id = ?`, [player.id], (err, tradeStats) => {
        
        db.all(`SELECT h.*, s.symbol, s.name as stock_name, s.current_price,
                (s.current_price - h.avg_price) * h.quantity as profit
                FROM holdings h
                JOIN stocks s ON h.stock_id = s.id
                WHERE h.player_id = ?`, [player.id], (err, holdings) => {
          
          let stockValue = 0;
          holdings.forEach(h => stockValue += h.quantity * h.current_price);
          const totalValue = player.cash + stockValue;
          
          res.json({
            player: {
              name: player.name,
              cash: player.cash,
              stockValue,
              totalValue,
              totalProfit: totalValue - 100000,
              profitPercent: (totalValue - 100000) / 100000 * 100
            },
            dailyRecords,
            tradeStats: tradeStats[0],
            currentHoldings: holdings
          });
        });
      });
    });
  });
});

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'welcome', data: 'Connected to stock market' }));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
