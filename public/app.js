const API_BASE = '';
let ws = null;
let currentPlayer = null;
let stocks = {};
let priceHistory = {};
let selectedStock = null;
let assetHistory = [100000];
let playerData = { cash: 100000, holdings: [], trades: [] };

let isTrading = false;
let tradeCooldown = 300;

document.addEventListener('DOMContentLoaded', () => {
    initEventListeners();
    connectWebSocket();
    resizeCanvases();
});

function initEventListeners() {
    document.getElementById('start-btn').addEventListener('click', handleStart);
    document.getElementById('username-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleStart();
    });
    
    document.getElementById('buy-btn').addEventListener('click', () => handleTrade('buy'));
    document.getElementById('sell-btn').addEventListener('click', () => handleTrade('sell'));
    document.getElementById('close-news').addEventListener('click', hideNewsModal);
    
    window.addEventListener('resize', resizeCanvases);
    
    initCanvasTouchHandlers();
}

function initCanvasTouchHandlers() {
    const stockCanvas = document.getElementById('stock-chart');
    const assetCanvas = document.getElementById('asset-chart');
    
    let touchStartX = 0;
    let touchStartY = 0;
    let initialPinchDistance = 0;
    let isPinching = false;
    
    function preventTouchDefaults(e) {
        if (e.cancelable) {
            e.preventDefault();
        }
        e.stopPropagation();
        return false;
    }
    
    function getPinchDistance(touches) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
    }
    
    [stockCanvas, assetCanvas].forEach(canvas => {
        canvas.addEventListener('touchstart', (e) => {
            if (e.touches.length === 2) {
                isPinching = true;
                initialPinchDistance = getPinchDistance(e.touches);
                preventTouchDefaults(e);
            } else if (e.touches.length === 1) {
                touchStartX = e.touches[0].clientX;
                touchStartY = e.touches[0].clientY;
            }
        }, { passive: false });
        
        canvas.addEventListener('touchmove', (e) => {
            if (isPinching || e.touches.length === 2) {
                preventTouchDefaults(e);
                return;
            }
            
            if (e.touches.length === 1) {
                const touchX = e.touches[0].clientX;
                const touchY = e.touches[0].clientY;
                const deltaX = Math.abs(touchX - touchStartX);
                const deltaY = Math.abs(touchY - touchStartY);
                
                if (deltaX > deltaY * 0.5) {
                    preventTouchDefaults(e);
                }
            }
        }, { passive: false });
        
        canvas.addEventListener('touchend', (e) => {
            if (e.touches.length < 2) {
                isPinching = false;
            }
        });
        
        canvas.addEventListener('touchcancel', () => {
            isPinching = false;
        });
    });
}

function resizeCanvases() {
    const stockCanvas = document.getElementById('stock-chart');
    const assetCanvas = document.getElementById('asset-chart');
    
    stockCanvas.width = stockCanvas.parentElement.clientWidth - 40;
    stockCanvas.height = 280;
    assetCanvas.width = assetCanvas.parentElement.clientWidth - 40;
    assetCanvas.height = 220;
}

function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}`);
    
    ws.onopen = () => console.log('Connected to server');
    
    ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        handleWebSocketMessage(message);
    };
    
    ws.onclose = () => setTimeout(connectWebSocket, 3000);
    ws.onerror = (error) => console.error('WebSocket error:', error);
}

function handleWebSocketMessage(message) {
    switch(message.type) {
        case 'prices':
            updatePrices(message.data);
            break;
        case 'news':
            showNewsModal(message.data);
            break;
        case 'order_triggered':
            const order = message.data.order;
            if (message.data.playerName === currentPlayer) {
                alert(`条件单触发！\n${order.symbol} ${order.condition_type === 'take_profit' ? '止盈' : '止损'}${order.type === 'buy' ? '买入' : '卖出'} ${order.quantity}股`);
                loadPlayerData();
                loadConditionalOrders();
            }
            break;
    }
}

function handleStart() {
    const name = document.getElementById('username-input').value.trim();
    if (!name) {
        alert('请输入昵称');
        return;
    }
    
    registerPlayer(name);
}

async function registerPlayer(name) {
    try {
        const response = await fetch(`${API_BASE}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        
        if (response.ok) {
            currentPlayer = name;
            localStorage.setItem('stockGamePlayer', name);
            document.getElementById('login-screen').style.display = 'none';
            document.getElementById('game-screen').style.display = 'block';
            document.getElementById('player-info').style.display = 'flex';
            document.getElementById('player-name').textContent = `玩家: ${name}`;
            
            await loadStocks();
            await loadPlayerData();
            await loadRanking();
            drawStockChart();
            drawAssetChart();
            initAfterLogin();
        }
    } catch (error) {
        console.error('Registration error:', error);
    }
}

async function loadStocks() {
    try {
        const response = await fetch(`${API_BASE}/api/stocks`);
        const data = await response.json();
        data.forEach(stock => {
            stocks[stock.symbol] = stock;
        });
        renderStockList();
        if (data.length > 0) selectStock(data[0].symbol);
    } catch (error) {
        console.error('Load stocks error:', error);
    }
}

async function loadPlayerData() {
    if (!currentPlayer) return;
    
    try {
        const response = await fetch(`${API_BASE}/api/player/${currentPlayer}`);
        const data = await response.json();
        playerData.cash = data.player.cash;
        playerData.holdings = data.holdings || [];
        playerData.trades = data.trades || [];
        
        updatePlayerDisplay();
        renderHoldings();
        renderTrades();
    } catch (error) {
        console.error('Load player error:', error);
    }
}

async function loadRanking() {
    try {
        const response = await fetch(`${API_BASE}/api/ranking`);
        const data = await response.json();
        renderRanking(data);
    } catch (error) {
        console.error('Load ranking error:', error);
    }
}

function updatePrices(newPrices) {
    Object.keys(newPrices).forEach(symbol => {
        if (stocks[symbol]) {
            stocks[symbol].current_price = newPrices[symbol].current_price;
        }
    });
    
    renderStockList();
    if (selectedStock) {
        updateSelectedStockInfo();
        loadPriceHistory(selectedStock);
    }
    updatePlayerDisplay();
    renderHoldings();
}

async function loadPriceHistory(symbol) {
    try {
        const response = await fetch(`${API_BASE}/api/history/${symbol}`);
        priceHistory[symbol] = await response.json();
        drawStockChart();
    } catch (error) {
        console.error('Load history error:', error);
    }
}

function renderStockList() {
    const container = document.getElementById('stocks-container');
    container.innerHTML = '';
    
    Object.values(stocks).forEach(stock => {
        const change = stock.current_price - stock.base_price;
        const changePercent = (change / stock.base_price) * 100;
        const isUp = change >= 0;
        
        const item = document.createElement('div');
        item.className = `stock-item ${selectedStock === stock.symbol ? 'selected' : ''}`;
        item.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="symbol">${stock.symbol}</span>
                <span class="price ${isUp ? 'up' : 'down'}">¥${stock.current_price.toFixed(2)}</span>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="name">${stock.name}</span>
                <span class="change ${isUp ? 'up' : 'down'}" style="color: ${isUp ? '#69f0ae' : '#ff5252'}">
                    ${isUp ? '+' : ''}${changePercent.toFixed(2)}%
                </span>
            </div>
        `;
        item.addEventListener('click', () => selectStock(stock.symbol));
        container.appendChild(item);
    });
}

function selectStock(symbol) {
    selectedStock = symbol;
    renderStockList();
    updateSelectedStockInfo();
    loadPriceHistory(symbol);
    
    document.getElementById('trade-form').style.display = 'block';
}

function updateSelectedStockInfo() {
    if (!selectedStock) return;
    
    const stock = stocks[selectedStock];
    const change = stock.current_price - stock.base_price;
    const changePercent = (change / stock.base_price) * 100;
    const isUp = change >= 0;
    
    const infoDiv = document.getElementById('selected-stock-info');
    infoDiv.innerHTML = `
        <div class="stock-name">${stock.symbol} - ${stock.name}</div>
        <div class="stock-price ${isUp ? 'up' : 'down'}">¥${stock.current_price.toFixed(2)}</div>
        <div class="stock-change" style="color: ${isUp ? '#69f0ae' : '#ff5252'}">
            ${isUp ? '↑' : '↓'} ${isUp ? '+' : ''}${change.toFixed(2)} (${isUp ? '+' : ''}${changePercent.toFixed(2)}%)
        </div>
        <div style="margin-top: 10px; font-size: 12px; color: #9e9e9e;">
            波动率: ${(stock.volatility * 100).toFixed(1)}%
        </div>
    `;
    
    document.getElementById('chart-title').textContent = `${stock.symbol} 走势`;
}

async function handleTrade(type) {
    if (!selectedStock || !currentPlayer) return;
    if (isTrading) {
        showTradeMessage('请等待上一笔交易完成', 'error');
        return;
    }
    
    const quantity = parseInt(document.getElementById('trade-quantity').value);
    if (!quantity || quantity <= 0) {
        showTradeMessage('请输入有效数量', 'error');
        return;
    }
    
    isTrading = true;
    
    try {
        const response = await fetch(`${API_BASE}/api/trade`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                playerName: currentPlayer,
                symbol: selectedStock,
                type,
                quantity
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showTradeMessage(data.message, 'success');
            await loadPlayerData();
            await loadRanking();
        } else {
            showTradeMessage(data.error, 'error');
        }
    } catch (error) {
        showTradeMessage('交易失败', 'error');
        console.error('Trade error:', error);
    } finally {
        setTimeout(() => {
            isTrading = false;
        }, tradeCooldown);
    }
}

function showTradeMessage(message, type) {
    const msgDiv = document.getElementById('trade-message');
    msgDiv.textContent = message;
    msgDiv.className = `trade-message ${type}`;
    
    setTimeout(() => {
        msgDiv.textContent = '';
        msgDiv.className = 'trade-message';
    }, 3000);
}

function updatePlayerDisplay() {
    let stockValue = 0;
    playerData.holdings.forEach(h => {
        const currentPrice = stocks[h.symbol]?.current_price || h.avg_price;
        stockValue += h.quantity * currentPrice;
    });
    
    const totalValue = playerData.cash + stockValue;
    const profit = totalValue - 100000;
    const profitPercent = (profit / 100000) * 100;
    const isProfit = profit >= 0;
    
    document.getElementById('cash-balance').textContent = `¥${playerData.cash.toLocaleString()}`;
    document.getElementById('total-value').textContent = `¥${totalValue.toLocaleString()}`;
    
    const profitDiv = document.getElementById('profit-display');
    profitDiv.textContent = `盈亏: ¥${profit.toLocaleString(undefined, { minimumFractionDigits: 2 })} (${isProfit ? '+' : ''}${profitPercent.toFixed(2)}%)`;
    profitDiv.className = `profit ${isProfit ? '' : 'negative'}`;
    
    assetHistory.push(totalValue);
    if (assetHistory.length > 100) assetHistory.shift();
    drawAssetChart();
}

function renderHoldings() {
    const container = document.getElementById('holdings-container');
    
    if (playerData.holdings.length === 0) {
        container.innerHTML = '<p class="hint">暂无持仓</p>';
        return;
    }
    
    container.innerHTML = '';
    playerData.holdings.forEach(h => {
        const currentPrice = stocks[h.symbol]?.current_price || h.avg_price;
        const profit = (currentPrice - h.avg_price) * h.quantity;
        const profitPercent = ((currentPrice - h.avg_price) / h.avg_price) * 100;
        const isProfit = profit >= 0;
        
        const item = document.createElement('div');
        item.className = 'holding-item';
        item.innerHTML = `
            <div class="holding-header">
                <span class="symbol">${h.symbol}</span>
                <span class="qty">${h.quantity}股</span>
            </div>
            <div class="holding-details">
                <span>成本: ¥${h.avg_price.toFixed(2)}</span>
                <span class="profit ${isProfit ? 'up' : 'down'}">
                    ${isProfit ? '+' : ''}¥${profit.toFixed(2)}
                    (${isProfit ? '+' : ''}${profitPercent.toFixed(2)}%)
                </span>
            </div>
        `;
        container.appendChild(item);
    });
}

function renderRanking(rankings) {
    const container = document.getElementById('ranking-container');
    
    if (!rankings || rankings.length === 0) {
        container.innerHTML = '<p class="hint">暂无数据</p>';
        return;
    }
    
    container.innerHTML = '';
    rankings.slice(0, 10).forEach((player, index) => {
        const isProfit = player.profit >= 0;
        let rankClass = '';
        if (index === 0) rankClass = 'gold';
        else if (index === 1) rankClass = 'silver';
        else if (index === 2) rankClass = 'bronze';
        
        const item = document.createElement('div');
        item.className = 'ranking-item';
        item.innerHTML = `
            <span class="rank ${rankClass}">${index + 1}</span>
            <span class="player-name">${player.name}</span>
            <span class="player-total ${isProfit ? 'up' : 'down'}">
                ${isProfit ? '+' : ''}${player.profitPercent.toFixed(2)}%
            </span>
        `;
        container.appendChild(item);
    });
}

function renderTrades() {
    const container = document.getElementById('trades-container');
    
    if (!playerData.trades || playerData.trades.length === 0) {
        container.innerHTML = '<p class="hint">暂无交易记录</p>';
        return;
    }
    
    container.innerHTML = '';
    playerData.trades.slice(0, 10).forEach(trade => {
        const isBuy = trade.type === 'buy';
        const item = document.createElement('div');
        item.className = `trade-item ${trade.type}`;
        
        const time = new Date(trade.timestamp).toLocaleTimeString();
        item.innerHTML = `
            <div class="trade-header">
                <span class="trade-type">${trade.type}</span>
                <span class="trade-symbol">${trade.symbol}</span>
            </div>
            <div class="trade-details">
                <span>${trade.quantity}股 × ¥${trade.price.toFixed(2)}</span>
                <span>${time}</span>
            </div>
        `;
        container.appendChild(item);
    });
}

function drawStockChart() {
    const canvas = document.getElementById('stock-chart');
    const ctx = canvas.getContext('2d');
    const history = priceHistory[selectedStock] || [];
    
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    if (history.length < 2) {
        ctx.fillStyle = '#757575';
        ctx.font = '14px Microsoft YaHei';
        ctx.textAlign = 'center';
        ctx.fillText('等待数据...', canvas.width / 2, canvas.height / 2);
        return;
    }
    
    const padding = { top: 20, right: 60, bottom: 30, left: 10 };
    const chartWidth = canvas.width - padding.left - padding.right;
    const chartHeight = canvas.height - padding.top - padding.bottom;
    
    let minPrice = Infinity, maxPrice = -Infinity;
    history.forEach(candle => {
        minPrice = Math.min(minPrice, candle.low);
        maxPrice = Math.max(maxPrice, candle.high);
    });
    
    const priceRange = maxPrice - minPrice || 1;
    const candleWidth = Math.max(2, chartWidth / history.length - 2);
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
        const y = padding.top + (chartHeight / 4) * i;
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(canvas.width - padding.right, y);
        ctx.stroke();
        
        const price = maxPrice - (priceRange / 4) * i;
        ctx.fillStyle = '#757575';
        ctx.font = '10px Microsoft YaHei';
        ctx.textAlign = 'left';
        ctx.fillText(`¥${price.toFixed(2)}`, canvas.width - padding.right + 5, y + 4);
    }
    
    history.forEach((candle, index) => {
        const x = padding.left + (index / history.length) * chartWidth + candleWidth / 2;
        const isUp = candle.close >= candle.open;
        
        const openY = padding.top + ((maxPrice - candle.open) / priceRange) * chartHeight;
        const closeY = padding.top + ((maxPrice - candle.close) / priceRange) * chartHeight;
        const highY = padding.top + ((maxPrice - candle.high) / priceRange) * chartHeight;
        const lowY = padding.top + ((maxPrice - candle.low) / priceRange) * chartHeight;
        
        ctx.strokeStyle = isUp ? '#69f0ae' : '#ff5252';
        ctx.fillStyle = isUp ? '#69f0ae' : '#ff5252';
        ctx.lineWidth = 1;
        
        ctx.beginPath();
        ctx.moveTo(x, highY);
        ctx.lineTo(x, lowY);
        ctx.stroke();
        
        const bodyTop = Math.min(openY, closeY);
        const bodyHeight = Math.max(Math.abs(closeY - openY), 2);
        ctx.fillRect(x - candleWidth / 2, bodyTop, candleWidth, bodyHeight);
    });
    
    const lastCandle = history[history.length - 1];
    const lastCloseY = padding.top + ((maxPrice - lastCandle.close) / priceRange) * chartHeight;
    ctx.beginPath();
    ctx.moveTo(padding.left, lastCloseY);
    ctx.lineTo(canvas.width - padding.right, lastCloseY);
    ctx.strokeStyle = 'rgba(79, 195, 247, 0.3)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
}

function drawAssetChart() {
    const canvas = document.getElementById('asset-chart');
    const ctx = canvas.getContext('2d');
    
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    if (assetHistory.length < 2) {
        ctx.fillStyle = '#757575';
        ctx.font = '14px Microsoft YaHei';
        ctx.textAlign = 'center';
        ctx.fillText('资产走势', canvas.width / 2, canvas.height / 2);
        return;
    }
    
    const padding = { top: 20, right: 60, bottom: 20, left: 10 };
    const chartWidth = canvas.width - padding.left - padding.right;
    const chartHeight = canvas.height - padding.top - padding.bottom;
    
    const minValue = Math.min(...assetHistory);
    const maxValue = Math.max(...assetHistory);
    const valueRange = maxValue - minValue || 1;
    const baseY = padding.top + ((maxValue - 100000) / valueRange) * chartHeight;
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
        const y = padding.top + (chartHeight / 4) * i;
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(canvas.width - padding.right, y);
        ctx.stroke();
    }
    
    ctx.beginPath();
    ctx.moveTo(padding.left, baseY);
    ctx.lineTo(canvas.width - padding.right, baseY);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();
    
    const isUp = assetHistory[assetHistory.length - 1] >= 100000;
    const gradient = ctx.createLinearGradient(0, padding.top, 0, canvas.height - padding.bottom);
    if (isUp) {
        gradient.addColorStop(0, 'rgba(105, 240, 174, 0.3)');
        gradient.addColorStop(1, 'rgba(105, 240, 174, 0)');
    } else {
        gradient.addColorStop(0, 'rgba(255, 82, 82, 0)');
        gradient.addColorStop(1, 'rgba(255, 82, 82, 0.3)');
    }
    
    ctx.beginPath();
    ctx.moveTo(padding.left, baseY);
    assetHistory.forEach((value, index) => {
        const x = padding.left + (index / (assetHistory.length - 1)) * chartWidth;
        const y = padding.top + ((maxValue - value) / valueRange) * chartHeight;
        if (index === 0) {
            ctx.lineTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    });
    ctx.lineTo(canvas.width - padding.right, baseY);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
    
    ctx.beginPath();
    assetHistory.forEach((value, index) => {
        const x = padding.left + (index / (assetHistory.length - 1)) * chartWidth;
        const y = padding.top + ((maxValue - value) / valueRange) * chartHeight;
        if (index === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    });
    ctx.strokeStyle = isUp ? '#69f0ae' : '#ff5252';
    ctx.lineWidth = 2;
    ctx.stroke();
    
    const lastValue = assetHistory[assetHistory.length - 1];
    const lastY = padding.top + ((maxValue - lastValue) / valueRange) * chartHeight;
    const lastX = canvas.width - padding.right;
    
    ctx.beginPath();
    ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
    ctx.fillStyle = isUp ? '#69f0ae' : '#ff5252';
    ctx.fill();
    
    ctx.fillStyle = '#757575';
    ctx.font = '10px Microsoft YaHei';
    ctx.textAlign = 'left';
    ctx.fillText(`¥${lastValue.toLocaleString()}`, lastX + 8, lastY + 4);
}

function showNewsModal(news) {
    document.getElementById('news-title').textContent = `📰 ${news.title}`;
    
    let impactText = news.positive ? '利好消息！' : '利空消息！';
    impactText += '\n\n受影响的股票：';
    Object.keys(news.impact).forEach(symbol => {
        const impactPercent = news.impact[symbol] * 100;
        const stockName = stocks[symbol]?.name || symbol;
        impactText += `\n${stockName} (${symbol}): ${impactPercent > 0 ? '+' : ''}${impactPercent}%`;
    });
    
    document.getElementById('news-impact').textContent = impactText;
    document.getElementById('news-modal').style.display = 'flex';
}

function hideNewsModal() {
    document.getElementById('news-modal').style.display = 'none';
}

setInterval(() => {
    if (currentPlayer) {
        loadRanking();
        if (currentRoom) loadRoomRanking();
    }
}, 5000);

let selectedGroupColor = '#4fc3f7';
let currentRoom = null;
let watchlistGroups = [];
let conditionalOrders = [];

function initNewEventListeners() {
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });
    
    document.getElementById('create-group-btn')?.addEventListener('click', showGroupModal);
    document.getElementById('cancel-group-btn')?.addEventListener('click', hideGroupModal);
    document.getElementById('confirm-group-btn')?.addEventListener('click', createWatchlistGroup);
    
    document.querySelectorAll('.color-option').forEach(opt => {
        opt.addEventListener('click', () => {
            document.querySelectorAll('.color-option').forEach(o => o.classList.remove('selected'));
            opt.classList.add('selected');
            selectedGroupColor = opt.dataset.color;
        });
    });
    
    document.getElementById('create-order-btn')?.addEventListener('click', showOrderModal);
    document.getElementById('cancel-order-btn')?.addEventListener('click', hideOrderModal);
    document.getElementById('confirm-order-btn')?.addEventListener('click', createConditionalOrder);
    
    document.getElementById('create-room-btn')?.addEventListener('click', createRoom);
    document.getElementById('join-room-btn')?.addEventListener('click', joinRoom);
    document.getElementById('leave-room-btn')?.addEventListener('click', leaveRoom);
    
    document.getElementById('export-btn')?.addEventListener('click', exportTradeHistory);
}

function switchTab(tabName) {
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.tab === tabName);
    });
    
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.remove('active');
    });
    
    document.getElementById(`tab-${tabName}`)?.classList.add('active');
    
    if (tabName === 'watchlist' && currentPlayer) loadWatchlist();
    if (tabName === 'orders' && currentPlayer) loadConditionalOrders();
    if (tabName === 'history' && currentPlayer) loadPerformanceData();
    if (tabName === 'room') renderRoomUI();
}

function showGroupModal() {
    document.getElementById('group-modal').style.display = 'flex';
    document.getElementById('group-name-input').value = '';
}

function hideGroupModal() {
    document.getElementById('group-modal').style.display = 'none';
}

async function createWatchlistGroup() {
    const name = document.getElementById('group-name-input').value.trim();
    if (!name) {
        alert('请输入分组名称');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/watchlist/group`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerName: currentPlayer, name, color: selectedGroupColor })
        });
        
        if (response.ok) {
            hideGroupModal();
            loadWatchlist();
        }
    } catch (error) {
        console.error('Create group error:', error);
    }
}

async function loadWatchlist() {
    try {
        const response = await fetch(`${API_BASE}/api/watchlist/${currentPlayer}`);
        watchlistGroups = await response.json();
        renderWatchlist();
    } catch (error) {
        console.error('Load watchlist error:', error);
    }
}

function renderWatchlist() {
    const container = document.getElementById('watchlist-groups');
    
    if (!watchlistGroups || watchlistGroups.length === 0) {
        container.innerHTML = '<p class="hint">暂无分组，点击上方按钮创建</p>';
        return;
    }
    
    container.innerHTML = watchlistGroups.map(group => {
        const groupStocks = (group.stock_ids || []).map(id => {
            const stock = Object.values(stocks).find(s => s.id === id);
            return stock ? renderWatchlistStock(group.id, stock) : '';
        }).join('');
        
        return `
            <div class="watchlist-group">
                <div class="watchlist-group-header">
                    <h3>
                        <span class="group-color" style="background:${group.color}"></span>
                        ${group.name}
                    </h3>
                    <div class="group-actions">
                        <button onclick="addToWatchlist(${group.id})">+ 添加</button>
                        <button onclick="deleteWatchlistGroup(${group.id})" style="background:rgba(255,82,82,0.2);color:#ff5252">删除</button>
                    </div>
                </div>
                <div class="watchlist-stocks">
                    ${groupStocks || '<p class="hint">该分组暂无股票</p>'}
                    <button class="add-stock-btn" onclick="addToWatchlist(${group.id})">+ 添加股票</button>
                </div>
            </div>
        `;
    }).join('');
}

function renderWatchlistStock(groupId, stock) {
    const change = stock.current_price - stock.base_price;
    const isUp = change >= 0;
    return `
        <div class="stock-item" onclick="selectStock('${stock.symbol}')">
            <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="symbol">${stock.symbol}</span>
                <span class="price ${isUp ? 'up' : 'down'}">¥${stock.current_price.toFixed(2)}</span>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="name">${stock.name}</span>
                <button onclick="event.stopPropagation();removeFromWatchlist(${groupId},'${stock.symbol}')" 
                        style="background:rgba(255,82,82,0.2);color:#ff5252;border:none;padding:3px 8px;border-radius:10px;cursor:pointer;font-size:11px;">
                    移除
                </button>
            </div>
        </div>
    `;
}

async function addToWatchlist(groupId) {
    const stockList = Object.values(stocks).map(s => `${s.symbol} - ${s.name}`).join('\n');
    const symbol = prompt(`选择要添加的股票代码：\n\n${stockList}`);
    
    if (!symbol) return;
    
    try {
        await fetch(`${API_BASE}/api/watchlist/stock`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groupId, symbol: symbol.toUpperCase() })
        });
        loadWatchlist();
    } catch (error) {
        console.error('Add to watchlist error:', error);
    }
}

async function removeFromWatchlist(groupId, symbol) {
    try {
        await fetch(`${API_BASE}/api/watchlist/stock`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groupId, symbol })
        });
        loadWatchlist();
    } catch (error) {
        console.error('Remove from watchlist error:', error);
    }
}

async function deleteWatchlistGroup(groupId) {
    if (!confirm('确定要删除这个分组吗？')) return;
    
    try {
        await fetch(`${API_BASE}/api/watchlist/group/${groupId}`, { method: 'DELETE' });
        loadWatchlist();
    } catch (error) {
        console.error('Delete group error:', error);
    }
}

function showOrderModal() {
    document.getElementById('order-modal').style.display = 'flex';
    
    const select = document.getElementById('order-stock-select');
    select.innerHTML = Object.values(stocks).map(s => 
        `<option value="${s.symbol}">${s.symbol} - ${s.name} (¥${s.current_price.toFixed(2)})</option>`
    ).join('');
    
    document.getElementById('order-price-input').value = '';
    document.getElementById('order-quantity-input').value = '10';
}

function hideOrderModal() {
    document.getElementById('order-modal').style.display = 'none';
}

async function createConditionalOrder() {
    const symbol = document.getElementById('order-stock-select').value;
    const type = document.getElementById('order-type-select').value;
    const conditionType = document.getElementById('order-condition-select').value;
    const targetPrice = parseFloat(document.getElementById('order-price-input').value);
    const quantity = parseInt(document.getElementById('order-quantity-input').value);
    
    if (!targetPrice || !quantity) {
        alert('请填写完整信息');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/conditional-order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerName: currentPlayer, symbol, type, conditionType, targetPrice, quantity })
        });
        
        if (response.ok) {
            hideOrderModal();
            loadConditionalOrders();
            alert('条件单创建成功！');
        }
    } catch (error) {
        console.error('Create order error:', error);
    }
}

async function loadConditionalOrders() {
    try {
        const response = await fetch(`${API_BASE}/api/conditional-orders/${currentPlayer}`);
        conditionalOrders = await response.json();
        renderConditionalOrders();
    } catch (error) {
        console.error('Load orders error:', error);
    }
}

function renderConditionalOrders() {
    const pending = conditionalOrders.filter(o => o.status === 'pending');
    const history = conditionalOrders.filter(o => o.status !== 'pending');
    
    const pendingContainer = document.getElementById('pending-orders');
    const historyContainer = document.getElementById('history-orders');
    
    pendingContainer.innerHTML = pending.length ? 
        pending.map(o => renderOrderCard(o)).join('') : 
        '<p class="hint">暂无条件单</p>';
    
    historyContainer.innerHTML = history.length ? 
        history.map(o => renderOrderCard(o)).join('') : 
        '<p class="hint">暂无历史记录</p>';
}

function renderOrderCard(order) {
    const typeText = order.type === 'buy' ? '买入' : '卖出';
    const conditionText = order.condition_type === 'take_profit' ? '止盈' : '止损';
    
    return `
        <div class="order-item ${order.status}">
            <div class="order-header">
                <h4>${order.symbol} - ${order.stock_name}</h4>
                <span class="order-status ${order.status}">
                    ${order.status === 'pending' ? '待触发' : 
                      order.status === 'triggered' ? '已触发' : 
                      order.status === 'cancelled' ? '已取消' : '失败'}
                </span>
            </div>
            <div class="order-details">
                <div class="order-detail">
                    <span class="order-detail-label">类型</span>
                    <span class="order-detail-value">${conditionText}${typeText}</span>
                </div>
                <div class="order-detail">
                    <span class="order-detail-label">目标价格</span>
                    <span class="order-detail-value">¥${order.target_price.toFixed(2)}</span>
                </div>
                <div class="order-detail">
                    <span class="order-detail-label">数量</span>
                    <span class="order-detail-value">${order.quantity}股</span>
                </div>
            </div>
            ${order.status === 'pending' ? 
                `<button class="cancel-order-btn" onclick="cancelConditionalOrder(${order.id})">取消</button>` : ''}
        </div>
    `;
}

async function cancelConditionalOrder(orderId) {
    if (!confirm('确定要取消这个条件单吗？')) return;
    
    try {
        await fetch(`${API_BASE}/api/conditional-order/${orderId}`, { method: 'DELETE' });
        loadConditionalOrders();
    } catch (error) {
        console.error('Cancel order error:', error);
    }
}

function renderRoomUI() {
    if (currentRoom) {
        document.getElementById('current-room').style.display = 'block';
        document.getElementById('room-forms').style.display = 'none';
        document.getElementById('room-name').textContent = currentRoom.name;
        document.getElementById('room-code').textContent = currentRoom.code;
        loadRoomRanking();
    } else {
        document.getElementById('current-room').style.display = 'none';
        document.getElementById('room-forms').style.display = 'grid';
    }
}

async function createRoom() {
    const name = document.getElementById('room-name-input').value.trim();
    const cash = parseInt(document.getElementById('room-cash-input').value) || 100000;
    
    if (!name) {
        alert('请输入房间名称');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/room/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerName: currentPlayer, name, initialCash: cash })
        });
        
        const data = await response.json();
        if (response.ok) {
            currentRoom = data;
            renderRoomUI();
            alert(`房间创建成功！房间码：${data.code}`);
        }
    } catch (error) {
        console.error('Create room error:', error);
    }
}

async function joinRoom() {
    const code = document.getElementById('room-code-input').value.trim().toUpperCase();
    
    if (!code) {
        alert('请输入房间码');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/room/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerName: currentPlayer, code })
        });
        
        const data = await response.json();
        if (response.ok) {
            currentRoom = data.room;
            renderRoomUI();
            alert('加入房间成功！');
        } else {
            alert(data.error || '加入失败');
        }
    } catch (error) {
        console.error('Join room error:', error);
    }
}

function leaveRoom() {
    if (confirm('确定要离开房间吗？')) {
        currentRoom = null;
        renderRoomUI();
    }
}

async function loadRoomRanking() {
    if (!currentRoom) return;
    
    try {
        const response = await fetch(`${API_BASE}/api/room/${currentRoom.code}/ranking`);
        const data = await response.json();
        
        const container = document.getElementById('room-ranking');
        container.innerHTML = data.rankings.map((r, i) => `
            <div class="ranking-item">
                <span class="rank ${i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : ''}">${i + 1}</span>
                <span class="player-name">${r.name}</span>
                <span class="player-total ${r.profitPercent >= 0 ? 'up' : 'down'}">
                    ${r.profitPercent >= 0 ? '+' : ''}${r.profitPercent.toFixed(2)}%
                </span>
            </div>
        `).join('');
    } catch (error) {
        console.error('Load room ranking error:', error);
    }
}

async function loadPerformanceData() {
    try {
        const response = await fetch(`${API_BASE}/api/history/${currentPlayer}/performance`);
        const data = await response.json();
        
        document.getElementById('stat-total').textContent = `¥${data.player.totalValue.toLocaleString()}`;
        document.getElementById('stat-profit').textContent = 
            `${data.player.totalProfit >= 0 ? '+' : ''}¥${data.player.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
        document.getElementById('stat-return').textContent = 
            `${data.player.profitPercent >= 0 ? '+' : ''}${data.player.profitPercent.toFixed(2)}%`;
        document.getElementById('stat-trades').textContent = data.tradeStats.total_trades || 0;
        
        renderHistoryChart(data.dailyRecords);
        renderHistoryHoldings(data.currentHoldings);
    } catch (error) {
        console.error('Load performance error:', error);
    }
}

function renderHistoryChart(records) {
    const canvas = document.getElementById('history-chart');
    const ctx = canvas.getContext('2d');
    
    canvas.width = canvas.parentElement.clientWidth - 40;
    canvas.height = 250;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    if (!records || records.length < 2) {
        ctx.fillStyle = '#757575';
        ctx.font = '14px Microsoft YaHei';
        ctx.textAlign = 'center';
        ctx.fillText('暂无足够数据', canvas.width / 2, canvas.height / 2);
        return;
    }
    
    const padding = { top: 20, right: 60, bottom: 30, left: 10 };
    const chartWidth = canvas.width - padding.left - padding.right;
    const chartHeight = canvas.height - padding.top - padding.bottom;
    
    const values = records.map(r => r.total_value);
    const minValue = Math.min(...values);
    const maxValue = Math.max(...values);
    const valueRange = maxValue - minValue || 1;
    const baseValue = 100000;
    const baseY = padding.top + ((maxValue - baseValue) / valueRange) * chartHeight;
    
    ctx.beginPath();
    ctx.moveTo(padding.left, baseY);
    ctx.lineTo(canvas.width - padding.right, baseY);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    
    const isUp = values[values.length - 1] >= baseValue;
    const gradient = ctx.createLinearGradient(0, padding.top, 0, canvas.height - padding.bottom);
    if (isUp) {
        gradient.addColorStop(0, 'rgba(105, 240, 174, 0.3)');
        gradient.addColorStop(1, 'rgba(105, 240, 174, 0)');
    } else {
        gradient.addColorStop(0, 'rgba(255, 82, 82, 0)');
        gradient.addColorStop(1, 'rgba(255, 82, 82, 0.3)');
    }
    
    ctx.beginPath();
    ctx.moveTo(padding.left, baseY);
    records.forEach((record, index) => {
        const x = padding.left + (index / (records.length - 1)) * chartWidth;
        const y = padding.top + ((maxValue - record.total_value) / valueRange) * chartHeight;
        ctx.lineTo(x, y);
    });
    ctx.lineTo(canvas.width - padding.right, baseY);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
    
    ctx.beginPath();
    records.forEach((record, index) => {
        const x = padding.left + (index / (records.length - 1)) * chartWidth;
        const y = padding.top + ((maxValue - record.total_value) / valueRange) * chartHeight;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = isUp ? '#69f0ae' : '#ff5252';
    ctx.lineWidth = 2;
    ctx.stroke();
}

function renderHistoryHoldings(holdings) {
    const container = document.getElementById('history-holdings');
    
    if (!holdings || holdings.length === 0) {
        container.innerHTML = '<p class="hint">暂无持仓</p>';
        return;
    }
    
    container.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>股票</th>
                    <th>数量</th>
                    <th>成本价</th>
                    <th>现价</th>
                    <th>盈亏</th>
                </tr>
            </thead>
            <tbody>
                ${holdings.map(h => {
                    const isUp = h.profit >= 0;
                    return `
                        <tr>
                            <td><strong>${h.symbol}</strong><br><small style="color:#9e9e9e">${h.stock_name}</small></td>
                            <td>${h.quantity}股</td>
                            <td>¥${h.avg_price.toFixed(2)}</td>
                            <td>¥${h.current_price.toFixed(2)}</td>
                            <td style="color:${isUp ? '#69f0ae' : '#ff5252'}">
                                ${isUp ? '+' : ''}¥${h.profit.toFixed(2)}
                            </td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
    `;
}

function exportTradeHistory() {
    window.open(`${API_BASE}/api/history/${currentPlayer}/export`, '_blank');
}

function initAfterLogin() {
    initNewEventListeners();
    document.getElementById('nav-tabs').style.display = 'flex';
    loadWatchlist();
    loadConditionalOrders();
}
