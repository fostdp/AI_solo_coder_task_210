const { expect } = require('chai');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!DOCTYPE html><html><body><canvas id="stock-chart"></canvas><canvas id="asset-chart"></canvas></body></html>');
global.document = dom.window.document;
global.window = dom.window;
global.HTMLElement = dom.window.HTMLElement;
global.TouchEvent = dom.window.TouchEvent;

let touchStartX = 0;
let touchStartY = 0;
let initialPinchDistance = 0;
let isPinching = false;
let preventDefaultCalled = false;
let stopPropagationCalled = false;

function getPinchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

function createTouchEvent(type, touches, options = {}) {
  const touchList = touches.map(t => ({
    clientX: t.x,
    clientY: t.y,
    identifier: t.id || 0
  }));
  
  return {
    type,
    touches: touchList,
    targetTouches: touchList,
    changedTouches: touchList,
    preventDefault: function() {
      preventDefaultCalled = true;
    },
    stopPropagation: function() {
      stopPropagationCalled = true;
    },
    cancelable: options.cancelable !== false
  };
}

function resetTouchState() {
  touchStartX = 0;
  touchStartY = 0;
  initialPinchDistance = 0;
  isPinching = false;
  preventDefaultCalled = false;
  stopPropagationCalled = false;
}

function handleTouchStart(e) {
  if (e.touches.length === 2) {
    isPinching = true;
    initialPinchDistance = getPinchDistance(e.touches);
    if (e.cancelable) {
      e.preventDefault();
    }
    e.stopPropagation();
    return false;
  } else if (e.touches.length === 1) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }
}

function handleTouchMove(e) {
  if (isPinching || e.touches.length === 2) {
    if (e.cancelable) {
      e.preventDefault();
    }
    e.stopPropagation();
    return false;
  }
  
  if (e.touches.length === 1) {
    const touchX = e.touches[0].clientX;
    const touchY = e.touches[0].clientY;
    const deltaX = Math.abs(touchX - touchStartX);
    const deltaY = Math.abs(touchY - touchStartY);
    
    if (deltaX > deltaY * 0.5) {
      if (e.cancelable) {
        e.preventDefault();
      }
      e.stopPropagation();
      return false;
    }
  }
}

function handleTouchEnd(e) {
  if (e.touches.length < 2) {
    isPinching = false;
  }
}

describe('K线缩放事件隔离测试', () => {
  beforeEach(() => {
    resetTouchState();
  });

  describe('双指缩放手势测试', () => {
    it('检测到双指触摸时应该设置isPinching为true', () => {
      expect(isPinching).to.be.false;
      
      const event = createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 200, y: 100 }
      ]);
      
      handleTouchStart(event);
      
      expect(isPinching).to.be.true;
      expect(preventDefaultCalled).to.be.true;
      expect(stopPropagationCalled).to.be.true;
    });

    it('双指触摸时应该计算初始距离', () => {
      const event = createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]);
      
      handleTouchStart(event);
      
      expect(initialPinchDistance).to.equal(200);
    });

    it('双指移动时应该阻止默认行为', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      
      resetTouchState();
      
      const moveEvent = createTouchEvent('touchmove', [
        { x: 100, y: 100 },
        { x: 250, y: 100 }
      ]);
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
      expect(stopPropagationCalled).to.be.true;
    });

    it('双指结束后手指少于2时应该清除pinch状态', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      
      expect(isPinching).to.be.true;
      
      handleTouchEnd(createTouchEvent('touchend', [{ x: 100, y: 100 }]));
      
      expect(isPinching).to.be.false;
    });

    it('双指事件应该与页面滚动隔离', () => {
      const startEvent = createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ], { cancelable: true });
      
      const moveEvent = createTouchEvent('touchmove', [
        { x: 100, y: 200 },
        { x: 300, y: 200 }
      ], { cancelable: true });
      
      handleTouchStart(startEvent);
      resetTouchState();
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
    });
  });

  describe('单指滑动手势测试', () => {
    it('单指触摸时应该记录起始位置', () => {
      const event = createTouchEvent('touchstart', [{ x: 150, y: 200 }]);
      
      handleTouchStart(event);
      
      expect(touchStartX).to.equal(150);
      expect(touchStartY).to.equal(200);
    });

    it('横向滑动应该阻止默认行为', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 200, y: 205 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
      expect(stopPropagationCalled).to.be.true;
    });

    it('纵向滑动不应该阻止默认行为', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 105, y: 300 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.false;
    });

    it('45度角滑动应该阻止默认行为', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 200, y: 300 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
    });

    it('横向滑动应该与页面滚动隔离', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 300, y: 210 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(stopPropagationCalled).to.be.true;
    });
  });

  describe('事件边界测试', () => {
    it('不可取消的事件不应该调用preventDefault', () => {
      const event = createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ], { cancelable: false });
      
      event.preventDefault = function() {
        throw new Error('不应该调用preventDefault');
      };
      
      handleTouchStart(event);
      expect(stopPropagationCalled).to.be.true;
    });

    it('单指变为双指应该进入pinch模式', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 100 }]));
      
      expect(isPinching).to.be.false;
      
      const secondTouch = createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]);
      
      handleTouchStart(secondTouch);
      
      expect(isPinching).to.be.true;
    });

    it('双指变为单指应该退出pinch模式', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      
      expect(isPinching).to.be.true;
      
      const endEvent = createTouchEvent('touchend', [{ x: 100, y: 100 }]);
      
      handleTouchEnd(endEvent);
      
      expect(isPinching).to.be.false;
    });

    it('触摸取消应该清除pinch状态', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      
      handleTouchEnd(createTouchEvent('touchcancel', []));
      
      expect(isPinching).to.be.false;
    });
  });

  describe('滑动阈值测试', () => {
    it('横向位移等于纵向的50%时应该阻止', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 150, y: 300 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
    });

    it('横向位移小于纵向的50%时不应该阻止', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 149, y: 300 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.false;
    });

    it('微小横向移动不应该阻止', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 102, y: 250 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.false;
    });

    it('大幅横向移动应该阻止', () => {
      handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 200 }]));
      
      const moveEvent = createTouchEvent('touchmove', [{ x: 400, y: 220 }], { cancelable: true });
      
      handleTouchMove(moveEvent);
      
      expect(preventDefaultCalled).to.be.true;
    });
  });

  describe('场景模拟测试', () => {
    it('完整的缩放手势流程', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      expect(isPinching).to.be.true;
      
      resetTouchState();
      handleTouchMove(createTouchEvent('touchmove', [
        { x: 120, y: 100 },
        { x: 280, y: 100 }
      ], { cancelable: true }));
      expect(preventDefaultCalled).to.be.true;
      
      resetTouchState();
      handleTouchMove(createTouchEvent('touchmove', [
        { x: 150, y: 100 },
        { x: 250, y: 100 }
      ], { cancelable: true }));
      expect(preventDefaultCalled).to.be.true;
      
      handleTouchEnd(createTouchEvent('touchend', [{ x: 150, y: 100 }]));
      expect(isPinching).to.be.false;
    });

    it('快速连续滑动不应该冲突', () => {
      for (let i = 0; i < 5; i++) {
        resetTouchState();
        handleTouchStart(createTouchEvent('touchstart', [{ x: 100 + i * 10, y: 200 }]));
        handleTouchMove(createTouchEvent('touchmove', [{ x: 200 + i * 10, y: 210 }], { cancelable: true }));
        handleTouchEnd(createTouchEvent('touchend', [{ x: 200 + i * 10, y: 210 }]));
      }
      
      expect(isPinching).to.be.false;
    });

    it('多只手指交替应该正确处理', () => {
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 100, y: 100 },
        { x: 300, y: 100 }
      ]));
      expect(isPinching).to.be.true;
      
      handleTouchEnd(createTouchEvent('touchend', [{ x: 100, y: 100 }]));
      expect(isPinching).to.be.false;
      
      handleTouchStart(createTouchEvent('touchstart', [
        { x: 300, y: 100 },
        { x: 400, y: 100 }
      ]));
      expect(isPinching).to.be.true;
    });
  });

  describe('性能测试', () => {
    it('应该快速处理触摸事件', () => {
      const startTime = Date.now();
      
      for (let i = 0; i < 1000; i++) {
        resetTouchState();
        handleTouchStart(createTouchEvent('touchstart', [{ x: 100, y: 100 }]));
        handleTouchMove(createTouchEvent('touchmove', [{ x: 200, y: 105 }], { cancelable: true }));
        handleTouchEnd(createTouchEvent('touchend', [{ x: 200, y: 105 }]));
      }
      
      const endTime = Date.now();
      const duration = endTime - startTime;
      
      expect(duration).to.be.below(100);
    });

    it('应该快速处理双指事件', () => {
      const startTime = Date.now();
      
      for (let i = 0; i < 1000; i++) {
        resetTouchState();
        handleTouchStart(createTouchEvent('touchstart', [
          { x: 100, y: 100 },
          { x: 300, y: 100 }
        ]));
        handleTouchMove(createTouchEvent('touchmove', [
          { x: 120, y: 100 },
          { x: 280, y: 100 }
        ], { cancelable: true }));
        handleTouchEnd(createTouchEvent('touchend', [{ x: 120, y: 100 }]));
      }
      
      const endTime = Date.now();
      const duration = endTime - startTime;
      
      expect(duration).to.be.below(100);
    });
  });
});
