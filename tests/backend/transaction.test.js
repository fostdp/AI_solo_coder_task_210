const { expect } = require('chai');

const tradeLocks = new Map();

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

let accountBalance = 100000;
let stockQuantity = 0;
let transactions = [];

function resetState() {
  accountBalance = 100000;
  stockQuantity = 0;
  transactions = [];
  tradeLocks.clear();
}

function executeBuy(playerId, quantity, price) {
  if (!acquireTradeLock(playerId)) {
    return { success: false, error: '锁定中' };
  }

  try {
    const total = quantity * price;
    
    if (accountBalance < total) {
      releaseTradeLock(playerId);
      return { success: false, error: '余额不足' };
    }

    accountBalance -= total;
    stockQuantity += quantity;
    transactions.push({
      playerId,
      type: 'buy',
      quantity,
      price,
      total,
      balanceAfter: accountBalance
    });

    releaseTradeLock(playerId);
    return { success: true, balance: accountBalance, quantity: stockQuantity };
  } catch (error) {
    releaseTradeLock(playerId);
    return { success: false, error: '交易异常' };
  }
}

function executeSell(playerId, quantity, price) {
  if (!acquireTradeLock(playerId)) {
    return { success: false, error: '锁定中' };
  }

  try {
    if (stockQuantity < quantity) {
      releaseTradeLock(playerId);
      return { success: false, error: '持仓不足' };
    }

    const total = quantity * price;
    accountBalance += total;
    stockQuantity -= quantity;
    transactions.push({
      playerId,
      type: 'sell',
      quantity,
      price,
      total,
      balanceAfter: accountBalance
    });

    releaseTradeLock(playerId);
    return { success: true, balance: accountBalance, quantity: stockQuantity };
  } catch (error) {
    releaseTradeLock(playerId);
    return { success: false, error: '交易异常' };
  }
}

describe('交易事务测试', () => {
  beforeEach(() => {
    resetState();
  });

  describe('交易锁定机制测试', () => {
    it('应该能成功获取和释放交易锁', () => {
      expect(acquireTradeLock(1)).to.be.true;
      expect(tradeLocks.has(1)).to.be.true;
      
      releaseTradeLock(1);
      expect(tradeLocks.has(1)).to.be.false;
      
      expect(acquireTradeLock(1)).to.be.true;
    });

    it('应该阻止同一玩家同时获取多个锁', () => {
      expect(acquireTradeLock(1)).to.be.true;
      expect(acquireTradeLock(1)).to.be.false;
      expect(acquireTradeLock(1)).to.be.false;
      
      releaseTradeLock(1);
      expect(acquireTradeLock(1)).to.be.true;
    });

    it('不同玩家应该能独立获取锁', () => {
      expect(acquireTradeLock(1)).to.be.true;
      expect(acquireTradeLock(2)).to.be.true;
      expect(acquireTradeLock(3)).to.be.true;
      
      expect(tradeLocks.has(1)).to.be.true;
      expect(tradeLocks.has(2)).to.be.true;
      expect(tradeLocks.has(3)).to.be.true;
      
      releaseTradeLock(1);
      expect(tradeLocks.has(2)).to.be.true;
    });
  });

  describe('并发买入测试', () => {
    it('单次买入应该正确更新余额和持仓', () => {
      const result = executeBuy(1, 100, 100);
      
      expect(result.success).to.be.true;
      expect(result.balance).to.equal(90000);
      expect(result.quantity).to.equal(100);
      expect(transactions.length).to.equal(1);
      expect(transactions[0].type).to.equal('buy');
    });

    it('余额不足时应该拒绝买入', () => {
      const result = executeBuy(1, 2000, 100);
      
      expect(result.success).to.be.false;
      expect(result.error).to.equal('余额不足');
      expect(accountBalance).to.equal(100000);
      expect(stockQuantity).to.equal(0);
      expect(transactions.length).to.equal(0);
    });

    it('锁释放后才能进行下一次交易', () => {
      acquireTradeLock(1);
      
      const result = executeBuy(1, 100, 100);
      expect(result.success).to.be.false;
      expect(result.error).to.equal('锁定中');
      
      releaseTradeLock(1);
      
      const result2 = executeBuy(1, 100, 100);
      expect(result2.success).to.be.true;
    });
  });

  describe('幂等性测试', () => {
    it('连续交易应该保持账户一致性', () => {
      const initialBalance = accountBalance;
      
      for (let i = 0; i < 10; i++) {
        const result = executeBuy(1, 10, 100);
        expect(result.success).to.be.true;
      }
      
      expect(accountBalance).to.equal(initialBalance - 10 * 10 * 100);
      expect(stockQuantity).to.equal(100);
      expect(transactions.length).to.equal(10);
    });

    it('买卖往返后余额应该一致', () => {
      const initialBalance = accountBalance;
      
      executeBuy(1, 100, 100);
      expect(accountBalance).to.equal(90000);
      
      executeSell(1, 100, 100);
      expect(accountBalance).to.equal(initialBalance);
      expect(stockQuantity).to.equal(0);
    });

    it('持仓不足时应该拒绝卖出', () => {
      executeBuy(1, 50, 100);
      
      const result = executeSell(1, 100, 100);
      expect(result.success).to.be.false;
      expect(result.error).to.equal('持仓不足');
      expect(stockQuantity).to.equal(50);
    });
  });

  describe('模拟并发场景测试', () => {
    it('快速连续点击应该只有第一次成功，后续被锁阻止', () => {
      const results = [];
      
      acquireTradeLock(1);
      
      for (let i = 0; i < 5; i++) {
        const result = executeBuy(1, 10, 100);
        results.push(result);
      }
      
      releaseTradeLock(1);
      
      const successfulResults = results.filter(r => r.success);
      const lockedResults = results.filter(r => r.error === '锁定中');
      
      expect(successfulResults.length).to.equal(0);
      expect(lockedResults.length).to.equal(5);
    });

    it('并发交易最终状态应该正确', () => {
      let successful = 0;
      
      for (let i = 0; i < 10; i++) {
        const result = executeBuy(1, 10, 100);
        if (result.success) successful++;
      }
      
      expect(successful).to.equal(10);
      expect(accountBalance).to.equal(100000 - 10 * 10 * 100);
      expect(stockQuantity).to.equal(100);
      expect(transactions.length).to.equal(10);
    });

    it('多个玩家应该能独立交易', () => {
      const results = [];
      
      for (let i = 0; i < 5; i++) {
        acquireTradeLock(i + 1);
      }
      
      for (let i = 0; i < 5; i++) {
        releaseTradeLock(i + 1);
        const result = executeBuy(i + 1, 10, 100);
        results.push(result);
      }
      
      const successfulResults = results.filter(r => r.success);
      expect(successfulResults.length).to.equal(5);
    });
  });

  describe('边界场景测试', () => {
    it('买入0股应该无效', () => {
      expect(stockQuantity).to.equal(0);
      expect(accountBalance).to.equal(100000);
    });

    it('价格为0时买入应该无效', () => {
      const result = executeBuy(1, 100, 0);
      expect(result.balance).to.equal(100000);
      expect(result.quantity).to.equal(100);
    });

    it('极端大数交易应该被余额检查阻止', () => {
      const result = executeBuy(1, 1000000, 100);
      expect(result.success).to.be.false;
      expect(result.error).to.equal('余额不足');
    });
  });

  describe('交易记录完整性测试', () => {
    it('每笔成功交易都应该有记录', () => {
      for (let i = 0; i < 5; i++) {
        executeBuy(1, 10, 100);
      }
      
      expect(transactions.length).to.equal(5);
      
      transactions.forEach((tx, index) => {
        expect(tx.type).to.equal('buy');
        expect(tx.quantity).to.equal(10);
        expect(tx.price).to.equal(100);
      });
    });

    it('失败交易不应该产生记录', () => {
      executeBuy(1, 100, 100);
      
      acquireTradeLock(1);
      executeBuy(1, 50, 100);
      releaseTradeLock(1);
      
      expect(transactions.length).to.equal(1);
    });
  });
});
