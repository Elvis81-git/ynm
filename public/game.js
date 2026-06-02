/* ==========================================================================
   Co-op Physics Draw - Client Side Game & Connection Logic
   ========================================================================== */

// --- Socket Connection ---
const socket = io();

// --- Collision Categories ---
const CAT_BEAM = 0x0004;
const CAT_JOINT = 0x0008;
const MAX_BEAMS = 12;

// --- UI Elements ---
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const roomPanel = document.getElementById('room-panel');
const waitingPanel = document.getElementById('waiting-panel');
const modalOverlay = document.getElementById('modal-overlay');

const btnCreateMode = document.getElementById('btn-create-mode');
const btnJoinMode = document.getElementById('btn-join-mode');
const inputRoomCode = document.getElementById('input-room-code');
const displayRoomCode = document.getElementById('display-room-code');
const roomStatusText = document.getElementById('room-status-text');

const slotP1 = document.getElementById('slot-p1');
const slotP2 = document.getElementById('slot-p2');
const cardRoleRunner = document.getElementById('card-role-runner');
const cardRoleHelper = document.getElementById('card-role-helper');
const roleWarningMsg = document.getElementById('role-warning-msg');

const hudRoleBadge = document.getElementById('hud-role-badge');
const hudRoleText = document.getElementById('hud-role-text');
const hudRoomCode = document.getElementById('hud-room-code');
const hudLevelTitle = document.getElementById('hud-level-title');
const btnRestartLevel = document.getElementById('btn-restart-level');
const btnLeaveGame = document.getElementById('btn-leave-game');
const btnShowInstructions = document.getElementById('btn-show-instructions');

const gameStatusBanner = document.getElementById('game-status-banner');
const statusBannerTitle = document.getElementById('status-banner-title');
const statusBannerSubtitle = document.getElementById('status-banner-subtitle');
const instructionsPanel = document.getElementById('instructions-panel');
const instructionContent = document.getElementById('instruction-content');

let instructionsTimeout = null;

const canvasContainer = document.getElementById('canvas-container');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');
const btnModalOk = document.getElementById('btn-modal-ok');

// --- Game State Variables ---
let myRole = null; // 'runner' or 'helper'
let myRoomCode = null;
let isGameActive = false;
let currentLevel = 1;
let playersData = {};
let isBridgeFrozen = true;

// Level 3 Temporary Platform Variables
let tempPlatformBody = null;
let tempPlatform = null;
let tempPlatformCoords = null;
let isDrawingTempPlatform = false;
let tempPlatformStart = null;
let tempPlatformCurrent = null;

// Matter.js Aliases
const { Engine, World, Bodies, Body, Constraint, Composite } = Matter;

// Physics Variables
let engine = null;
let world = null;
let playerBody = null;
let playerSensor = null;
let playerGrounded = false;
let canvas = null;
let ctx = null;

// Virtual coordinate system (fixed size, scaled visually via CSS)
const V_WIDTH = 1200;
const V_HEIGHT = 700;

// Game entities lists (for tracking and rendering)
let staticPlatforms = [];
let anchors = [];
let joints = []; // Bridge nodes { id, body }
let beams = [];   // Bridge connections { id, body, constraintA, constraintB, nodeAId, nodeBId, originalLength }
let slingshotPillars = [];
let slingshotCradle = null;
let slingshotConstraints = [];
let activeDragConstraint = null; // Temp constraint on Runner's end for Helper's drag
let helperDragTarget = null; // { x, y } target for drag constraint
let keyBody = null;
let exitDoor = null;
let exitGate = null; // Level 2 gate blocking the door
let isKeyCollected = false;
let isLevelCompleted = false;

// Drawing state for Helper
let isDrawingBeam = false;
let drawStartPoint = null;
let drawCurrentPoint = null;

// Drawing state for Slingshot drag (Helper side)
let isDraggingSlingshot = false;
let slingshotDragPoint = null;

// Particle System
let particles = [];

// Input state for Runner
const keys = {
  a: false,
  d: false,
  ArrowLeft: false,
  ArrowRight: false,
  Space: false,
  w: false,
  ArrowUp: false
};

// ==========================================================================
// 1. Lobby & Room Setup Logic
// ==========================================================================

// Create Room Request
btnCreateMode.addEventListener('click', () => {
  socket.emit('createRoom');
});

// Join Room Request
btnJoinMode.addEventListener('click', () => {
  const code = inputRoomCode.value.trim().toUpperCase();
  if (code.length === 4) {
    socket.emit('joinRoom', code);
  } else {
    alert('請輸入 4 位英文字母房間代碼！');
  }
});

// Room Created Callback
socket.on('roomCreated', ({ roomCode, players }) => {
  myRoomCode = roomCode;
  playersData = players;
  updateLobbyUI(roomCode, players);
});

// Room Joined Callback
socket.on('roomJoined', ({ roomCode, players }) => {
  myRoomCode = roomCode;
  playersData = players;
  updateLobbyUI(roomCode, players);
});

// Join Error
socket.on('joinError', (msg) => {
  alert(msg);
});

// Room Updated (e.g. Roles selected)
socket.on('roomUpdated', ({ players, runnerId, helperId }) => {
  playersData = players;
  updatePlayersList(players, runnerId, helperId);
  
  // Highlight chosen role card locally
  const myData = players[socket.id];
  if (myData) {
    myRole = myData.role;
    highlightRoleCard(myRole);
  }
});

// Role Select Error
socket.on('roleSelectError', (msg) => {
  roleWarningMsg.textContent = msg;
  setTimeout(() => { roleWarningMsg.textContent = ''; }, 3000);
});

// Select Role Buttons
cardRoleRunner.addEventListener('click', () => {
  if (myRole !== 'runner') {
    socket.emit('selectRole', { role: 'runner' });
  }
});

cardRoleHelper.addEventListener('click', () => {
  if (myRole !== 'helper') {
    socket.emit('selectRole', { role: 'helper' });
  }
});

// Lobby UI helper
function updateLobbyUI(roomCode, players) {
  roomPanel.classList.add('hidden');
  waitingPanel.classList.remove('hidden');
  displayRoomCode.textContent = roomCode;
  updatePlayersList(players, null, null);
}

// Update Player Slots
function updatePlayersList(players, runnerId, helperId) {
  const ids = Object.keys(players);
  
  // Slot 1
  if (ids[0]) {
    const isRunner = runnerId === ids[0];
    const isHelper = helperId === ids[0];
    slotP1.querySelector('.player-name').textContent = ids[0] === socket.id ? '您 (玩家 1)' : '玩家 1';
    slotP1.classList.add('active');
    slotP1.className = 'player-slot active';
    if (isRunner) slotP1.classList.add('role-runner');
    if (isHelper) slotP1.classList.add('role-helper');
  } else {
    slotP1.querySelector('.player-name').textContent = '等待連線...';
    slotP1.className = 'player-slot';
  }

  // Slot 2
  if (ids[1]) {
    const isRunner = runnerId === ids[1];
    const isHelper = helperId === ids[1];
    slotP2.querySelector('.player-name').textContent = ids[1] === socket.id ? '您 (玩家 2)' : '玩家 2';
    slotP2.classList.add('active');
    slotP2.className = 'player-slot active';
    if (isRunner) slotP2.classList.add('role-runner');
    if (isHelper) slotP2.classList.add('role-helper');
  } else {
    slotP2.querySelector('.player-name').textContent = '等待連線...';
    slotP2.className = 'player-slot';
  }

  // Gray out role options if taken by the OTHER player
  cardRoleRunner.classList.remove('disabled');
  cardRoleHelper.classList.remove('disabled');

  ids.forEach(id => {
    if (id !== socket.id) {
      const otherRole = players[id].role;
      if (otherRole === 'runner') cardRoleRunner.classList.add('disabled');
      if (otherRole === 'helper') cardRoleHelper.classList.add('disabled');
    }
  });

  if (ids.length < 2) {
    roomStatusText.textContent = '正在等待另一位玩家加入房間...';
  } else {
    roomStatusText.textContent = '兩位玩家已連線，請選擇角色！';
  }
}

// Highlight Role Card
function highlightRoleCard(role) {
  cardRoleRunner.classList.remove('selected');
  cardRoleHelper.classList.remove('selected');
  
  if (role === 'runner') {
    cardRoleRunner.classList.add('selected');
  } else if (role === 'helper') {
    cardRoleHelper.classList.add('selected');
  }
}

// Player Disconnected in lobby or game
socket.on('playerDisconnected', ({ socketId, players, runnerId, helperId }) => {
  playersData = players;
  if (isGameActive) {
    showModal('連線中斷', '另一位玩家已離開房間。遊戲已結束！');
  } else {
    updatePlayersList(players, runnerId, helperId);
    if (myRole) {
      // Re-apply role if still valid
      socket.emit('selectRole', { role: myRole });
    }
  }
});

// Game Start trigger
socket.on('gameStart', ({ runnerId, helperId }) => {
  isGameActive = true;
  currentLevel = 1;
  isLevelCompleted = false;
  isKeyCollected = false;
  
  // Transition screens
  lobbyScreen.classList.remove('active');
  gameScreen.classList.add('active');
  
  // Setup HUD
  hudRoomCode.textContent = myRoomCode;
  
  if (myRole === 'runner') {
    hudRoleBadge.className = 'hud-badge runner-theme';
    hudRoleText.textContent = '控制者 (Runner)';
    instructionContent.textContent = '使用 A/D 移動，空白鍵跳躍。踩上橋樑或按 T 鍵可啟動物理模擬。抵達右側傳送門通關！';
  } else {
    hudRoleBadge.className = 'hud-badge helper-theme';
    hudRoleText.textContent = '輔助者 (Helper)';
    instructionContent.textContent = '滑鼠點擊拖曳搭建橋樑，起點/終點可吸附。建造時橋樑處於冷凍狀態，按 T 鍵可啟動物理模擬測試結構！';
  }

  // Initialize Canvas
  setupCanvas();
  
  // Setup Virtual Dpad & Jump for touch screens
  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const virtualControls = document.getElementById('virtual-controls');
  if (myRole === 'runner' && isTouchDevice) {
    virtualControls.classList.remove('hidden');
    setupVirtualControls();
  } else {
    virtualControls.classList.add('hidden');
  }

  // Load physics for Level 1
  loadLevel(1);

  // Start Rendering & Physics loop
  requestAnimationFrame(drawLoop);
});

// Leave Room button
btnLeaveGame.addEventListener('click', () => {
  location.reload();
});

// Restart button
btnRestartLevel.addEventListener('click', () => {
  triggerRestart();
});

// Instructions button
btnShowInstructions.addEventListener('click', () => {
  showInstructionsTemporarily();
});

// Handle keys
window.addEventListener('keydown', (e) => {
  if (isGameActive && (e.key === 'r' || e.key === 'R')) {
    triggerRestart();
  }
  if (isGameActive && (e.key === 'h' || e.key === 'H')) {
    showInstructionsTemporarily();
  }
  if (isGameActive && currentLevel === 1 && (e.key === 't' || e.key === 'T')) {
    if (myRole === 'runner') {
      unfreezeBridge();
    } else {
      socket.emit('gameEvent', { type: 'unfreezeBridge' });
    }
  }
});

function triggerRestart() {
  if (myRole === 'runner') {
    loadLevel(currentLevel);
    socket.emit('gameEvent', { type: 'restartLevel', level: currentLevel });
  } else {
    socket.emit('gameEvent', { type: 'requestRestart' });
  }
}

function showInstructionsTemporarily() {
  if (!isGameActive) return;
  
  instructionsPanel.classList.add('show');
  
  if (instructionsTimeout) {
    clearTimeout(instructionsTimeout);
  }
  
  instructionsTimeout = setTimeout(() => {
    instructionsPanel.classList.remove('show');
    instructionsTimeout = null;
  }, 5000);
}

// Modal OK click
btnModalOk.addEventListener('click', () => {
  location.reload();
});

function showModal(title, body) {
  modalTitle.textContent = title;
  modalBody.textContent = body;
  modalOverlay.classList.remove('hidden');
}

// ==========================================================================
// 2. Physics & Level Architecture (Matter.js)
// ==========================================================================

function setupCanvas() {
  // Clear container
  canvasContainer.innerHTML = '';
  
  canvas = document.createElement('canvas');
  canvas.width = V_WIDTH;
  canvas.height = V_HEIGHT;
  ctx = canvas.getContext('2d');
  
  canvasContainer.appendChild(canvas);
  
  // Prevent context menu for right-click deletes
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  
  // Attach Canvas Mouse/Touch Events for Helper drawing
  canvas.addEventListener('mousedown', handleMouseDown);
  canvas.addEventListener('mousemove', handleMouseMove);
  window.addEventListener('mouseup', handleMouseUp);
  canvas.addEventListener('touchstart', handleTouchStart, { passive: false });
  canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
  window.addEventListener('touchend', handleTouchEnd, { passive: false });
}

function loadLevel(level) {
  currentLevel = level;
  isLevelCompleted = false;
  isKeyCollected = false;
  isDrawingBeam = false;
  isDraggingSlingshot = false;
  joints = [];
  beams = [];
  particles = [];
  hideStatusBanner();
  isBridgeFrozen = true;
  
  // Hide instructions on level load/change
  if (instructionsPanel) {
    instructionsPanel.classList.remove('show');
  }
  if (instructionsTimeout) {
    clearTimeout(instructionsTimeout);
    instructionsTimeout = null;
  }
  
  // Clear Level 3 variables
  if (tempPlatformBody && world) {
    World.remove(world, tempPlatformBody);
  }
  tempPlatformBody = null;
  tempPlatform = null;
  tempPlatformCoords = null;
  isDrawingTempPlatform = false;
  tempPlatformStart = null;
  tempPlatformCurrent = null;

  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const virtualControls = document.getElementById('virtual-controls');
  if (virtualControls) {
    if (myRole === 'runner' && isTouchDevice) {
      virtualControls.classList.remove('hidden');
    } else {
      virtualControls.classList.add('hidden');
    }
  }

  if (myRole === 'runner') {
    // Runner initializes Matter.js
    if (engine) {
      Engine.clear(engine);
    }
    
    engine = Engine.create({
      gravity: { y: 1.2 } // High gravity for responsive game feel
    });
    world = engine.world;

    // Boundary sensors to detect falling into pit (lava)
    // Pit triggers death
  }

  if (level === 1) {
    hudLevelTitle.textContent = `關卡 1: 結構工程學橋樑 (材料: ${beams.length}/${MAX_BEAMS})`;
    if (myRole === 'helper') {
      instructionContent.textContent = '點擊並拖曳以繪製木樑，起點/終點可吸附。建造時橋樑處於冷凍狀態，按 T 鍵可啟動物理模擬測試結構！';
    } else {
      instructionContent.textContent = '使用 A/D 移動，空白鍵跳躍。踩上橋樑或按 T 鍵可啟動物理模擬。抵達右側傳送門通關！';
    }

    // Static Platforms & Anchors
    if (myRole === 'runner') {
      // Left Platform
      const leftPlatform = Bodies.rectangle(125, 600, 250, 200, { isStatic: true, friction: 0.8 });
      // Right Platform
      const rightPlatform = Bodies.rectangle(1075, 600, 250, 200, { isStatic: true, friction: 0.8 });
      // Middle Pillar (Island support)
      const midPillar = Bodies.rectangle(600, 620, 120, 160, { isStatic: true, friction: 0.8 });
      
      staticPlatforms = [leftPlatform, rightPlatform, midPillar];
      World.add(world, staticPlatforms);

      // Define static anchor points in physics world
      anchors = [
        { id: 'a1', x: 235, y: 505, isStatic: true }, // Left cliff edge
        { id: 'a2', x: 170, y: 505, isStatic: true }, // Left cliff back
        { id: 'a3', x: 965, y: 505, isStatic: true }, // Right cliff edge
        { id: 'a4', x: 1030, y: 505, isStatic: true }, // Right cliff back
        { id: 'a5', x: 600, y: 545, isStatic: true },  // Middle pillar top
        { id: 'a6', x: 235, y: 570, isStatic: true },  // Left cliff lower
        { id: 'a7', x: 965, y: 570, isStatic: true },  // Right cliff lower
        { id: 'a8', x: 555, y: 590, isStatic: true },  // Middle pillar left lower
        { id: 'a9', x: 645, y: 590, isStatic: true }   // Middle pillar right lower
      ];

      // Add character (Runner)
      const playerRadius = 18;
      const mainPlayerBody = Bodies.circle(80, 450, playerRadius, {
        friction: 0.1,
        restitution: 0.05,
        density: 0.001
      });
      
      playerSensor = Bodies.rectangle(80, 450 + playerRadius, 24, 6, {
        isSensor: true,
        label: 'playerFoot'
      });

      playerBody = Body.create({
        parts: [mainPlayerBody, playerSensor],
        inertia: Infinity, // Prevent rotation of player character
        friction: 0.1
      });

      World.add(world, playerBody);

      // Goal exit portal
      exitDoor = { x: 1120, y: 460, width: 60, height: 80 };

      // Set up ground contact listener
      Matter.Events.on(engine, 'collisionActive', handleCollisions);
      Matter.Events.on(engine, 'collisionStart', handleCollisions);
      Matter.Events.on(engine, 'collisionEnd', handleCollisionEnd);
    } else {
      // Helper client just mock loads objects for layout rendering
      staticPlatforms = [
        { x: 125, y: 600, w: 250, h: 200 },
        { x: 1075, y: 600, w: 250, h: 200 },
        { x: 600, y: 620, w: 120, h: 160 }
      ];
      anchors = [
        { id: 'a1', x: 235, y: 505 },
        { id: 'a2', x: 170, y: 505 },
        { id: 'a3', x: 965, y: 505 },
        { id: 'a4', x: 1030, y: 505 },
        { id: 'a5', x: 600, y: 545 },
        { id: 'a6', x: 235, y: 570 },
        { id: 'a7', x: 965, y: 570 },
        { id: 'a8', x: 555, y: 590 },
        { id: 'a9', x: 645, y: 590 }
      ];
      exitDoor = { x: 1120, y: 460, width: 60, height: 80 };
    }

  } else if (level === 2) {
    hudLevelTitle.textContent = '關卡 2: 彈弓發射飛人';
    if (myRole === 'helper') {
      instructionContent.textContent = '控制者將會掉入彈弓發射籃中。拖曳發射籃（點擊發射籃並向後拉），瞄準空中高處的鑰匙，釋放後即可將控制者彈射升空！取得鑰匙才能打開右側的通關大門。';
    }

    if (myRole === 'runner') {
      // Bottom platform
      const ground = Bodies.rectangle(200, 620, 400, 160, { isStatic: true, friction: 0.8 });
      // Ledges / Obstacles
      const floatPlatform1 = Bodies.rectangle(600, 320, 200, 25, { isStatic: true, friction: 0.8 });
      const floatPlatform2 = Bodies.rectangle(800, 220, 180, 25, { isStatic: true, friction: 0.8 });
      // Right Ledge
      const rightLedge = Bodies.rectangle(1075, 580, 250, 240, { isStatic: true, friction: 0.8 });
      
      // Locked gate blocking door
      exitGate = Bodies.rectangle(960, 400, 20, 120, { isStatic: true, friction: 0.8 });

      staticPlatforms = [ground, floatPlatform1, floatPlatform2, rightLedge, exitGate];
      World.add(world, staticPlatforms);

      // Slingshot pillars (represented visually, anchors are static points)
      anchors = [
        { id: 's_left', x: 170, y: 420, isStatic: true },
        { id: 's_right', x: 330, y: 420, isStatic: true }
      ];

      // Slingshot Cradle (Physical dynamic platform that gets pulled - U-Shaped composite body)
      const cradleBottom = Bodies.rectangle(250, 460, 60, 10, {
        friction: 0.9,
        restitution: 0.05,
        density: 0.003
      });
      const cradleLeft = Bodies.rectangle(250 - 25, 460 - 15, 10, 30, {
        friction: 0.9,
        restitution: 0.05,
        density: 0.003
      });
      const cradleRight = Bodies.rectangle(250 + 25, 460 - 15, 10, 30, {
        friction: 0.9,
        restitution: 0.05,
        density: 0.003
      });
      
      slingshotCradle = Body.create({
        parts: [cradleBottom, cradleLeft, cradleRight],
        friction: 0.9,
        restitution: 0.05,
        density: 0.003,
        collisionFilter: {
          category: CAT_BEAM,
          mask: 1
        }
      });
      World.add(world, slingshotCradle);

      // Elastic constraints (Rubber bands)
      const elasticLeft = Constraint.create({
        pointA: { x: 170, y: 420 },
        bodyB: slingshotCradle,
        pointB: { x: -25, y: 0 },
        stiffness: 0.06,
        length: 70,
        damping: 0.05
      });
      const elasticRight = Constraint.create({
        pointA: { x: 330, y: 420 },
        bodyB: slingshotCradle,
        pointB: { x: 25, y: 0 },
        stiffness: 0.06,
        length: 70,
        damping: 0.05
      });
      slingshotConstraints = [elasticLeft, elasticRight];
      World.add(world, slingshotConstraints);

      // Player
      const playerRadius = 18;
      const mainPlayerBody = Bodies.circle(250, 300, playerRadius, {
        friction: 0.1,
        restitution: 0.05,
        density: 0.001
      });
      playerSensor = Bodies.rectangle(250, 300 + playerRadius, 24, 6, {
        isSensor: true,
        label: 'playerFoot'
      });
      playerBody = Body.create({
        parts: [mainPlayerBody, playerSensor],
        inertia: Infinity,
        friction: 0.1
      });
      World.add(world, playerBody);

      // Floating Key (Sensor)
      keyBody = Bodies.circle(600, 140, 15, {
        isStatic: true,
        isSensor: true
      });
      World.add(world, keyBody);

      // Goal Door
      exitDoor = { x: 1120, y: 420, width: 60, height: 80 };

      // Re-bind collisions
      Matter.Events.on(engine, 'collisionActive', handleCollisions);
      Matter.Events.on(engine, 'collisionStart', handleCollisions);
      Matter.Events.on(engine, 'collisionEnd', handleCollisionEnd);

    } else {
      // Helper client mock data
      staticPlatforms = [
        { x: 200, y: 620, w: 400, h: 160 },
        { x: 600, y: 320, w: 200, h: 25 },
        { x: 800, y: 220, w: 180, h: 25 },
        { x: 1075, y: 580, w: 250, h: 240 },
        { x: 960, y: 400, w: 20, h: 120 } // Gate
      ];
      anchors = [
        { id: 's_left', x: 170, y: 420 },
        { id: 's_right', x: 330, y: 420 }
      ];
      exitDoor = { x: 1120, y: 420, width: 60, height: 80 };
    }
  } else if (level === 3) {
    hudLevelTitle.textContent = '關卡 3: 合作懸空躍進';
    if (myRole === 'helper') {
      instructionContent.textContent = '按住滑鼠左鍵（或手指觸控）並拖曳來投影臨時全息平台。放開時平台會消失！平台最大長度為 3 個身位。';
    } else {
      instructionContent.textContent = '使用 A/D 移動，空白鍵跳躍。踩上輔助者建立的臨時全息平台跳到右側高平台通關！';
    }

    if (myRole === 'runner') {
      // Left Low Platform
      const leftPlatform = Bodies.rectangle(125, 600, 250, 200, { isStatic: true, friction: 0.8 });
      // Right High Platform
      const rightPlatform = Bodies.rectangle(1075, 500, 250, 400, { isStatic: true, friction: 0.8 });
      
      staticPlatforms = [leftPlatform, rightPlatform];
      World.add(world, staticPlatforms);

      // Player
      const playerRadius = 18;
      const mainPlayerBody = Bodies.circle(80, 450, playerRadius, {
        friction: 0.1,
        restitution: 0.05,
        density: 0.001
      });
      playerSensor = Bodies.rectangle(80, 450 + playerRadius, 24, 6, {
        isSensor: true,
        label: 'playerFoot'
      });
      playerBody = Body.create({
        parts: [mainPlayerBody, playerSensor],
        inertia: Infinity,
        friction: 0.1
      });
      World.add(world, playerBody);

      // Goal Door (Placed on top of the right high platform, height of platform is 400, top is 300)
      exitDoor = { x: 1120, y: 260, width: 60, height: 80 };

      // Re-bind collisions
      Matter.Events.on(engine, 'collisionActive', handleCollisions);
      Matter.Events.on(engine, 'collisionStart', handleCollisions);
      Matter.Events.on(engine, 'collisionEnd', handleCollisionEnd);
    } else {
      // Helper client mock data
      staticPlatforms = [
        { x: 125, y: 600, w: 250, h: 200 },
        { x: 1075, y: 500, w: 250, h: 400 }
      ];
      exitDoor = { x: 1120, y: 260, width: 60, height: 80 };
    }
  }
}

// Collisions Handler (Host side only)
function handleCollisions(event) {
  if (myRole !== 'runner') return;

  const pairs = event.pairs;
  let onGround = false;

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    
    // Check if player's foot sensor is colliding with platforms or beams
    if (pair.bodyA === playerSensor || pair.bodyB === playerSensor) {
      const otherBody = pair.bodyA === playerSensor ? pair.bodyB : pair.bodyA;
      
      // Skip colliding with main player body parts
      if (otherBody.parent === playerBody) continue;
      
      // If colliding with platform, beam, or slingshot cradle
      onGround = true;

      // Unfreeze bridge if player steps on a beam or joint
      if (currentLevel === 1 && isBridgeFrozen) {
        const isBeam = beams.some(b => b.body === otherBody);
        const isJoint = joints.some(j => j.body === otherBody);
        if (isBeam || isJoint) {
          unfreezeBridge();
        }
      }
    }

    // Check if player collected the key in Level 2
    if (currentLevel === 2 && !isKeyCollected) {
      if (keyBody && (pair.bodyA === keyBody || pair.bodyB === keyBody)) {
        const otherBody = pair.bodyA === keyBody ? pair.bodyB : pair.bodyA;
        if (otherBody.parent === playerBody) {
          isKeyCollected = true;
          // Open Gate: remove it from world
          if (exitGate) {
            World.remove(world, exitGate);
            // Spawn some opening particles
            spawnSuccessParticles(exitGate.position.x, exitGate.position.y, 40);
          }
          // Remove key body
          World.remove(world, keyBody);
          keyBody = null;
          
          socket.emit('gameEvent', { type: 'keyCollected' });
          spawnSuccessParticles(600, 140, 30);
          console.log('Key collected! Gate opened.');
        }
      }
    }
  }

  if (onGround) {
    playerGrounded = true;
  }
}

function handleCollisionEnd(event) {
  if (myRole !== 'runner') return;
  
  const pairs = event.pairs;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (pair.bodyA === playerSensor || pair.bodyB === playerSensor) {
      playerGrounded = false;
    }
  }
}

// ==========================================================================
// 3. Network Events & Sync Protocol
// ==========================================================================

// Handle keyboard input (Runner only)
window.addEventListener('keydown', (e) => {
  if (!isGameActive || myRole !== 'runner') return;
  if (e.key === 'a' || e.key === 'A') keys.a = true;
  if (e.key === 'd' || e.key === 'D') keys.d = true;
  if (e.key === 'ArrowLeft') keys.ArrowLeft = true;
  if (e.key === 'ArrowRight') keys.ArrowRight = true;
  if (e.key === ' ' || e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
    keys.Space = true;
  }
});

window.addEventListener('keyup', (e) => {
  if (!isGameActive || myRole !== 'runner') return;
  if (e.key === 'a' || e.key === 'A') keys.a = false;
  if (e.key === 'd' || e.key === 'D') keys.d = false;
  if (e.key === 'ArrowLeft') keys.ArrowLeft = false;
  if (e.key === 'ArrowRight') keys.ArrowRight = false;
  if (e.key === ' ' || e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
    keys.Space = false;
  }
});

// Listener for gameEvents (shared socket communication)
socket.on('gameEvent', (data) => {
  if (!isGameActive) return;

  // --- Runner (Host) Receiver ---
  if (myRole === 'runner') {
    if (data.type === 'requestRestart') {
      loadLevel(currentLevel);
      socket.emit('gameEvent', { type: 'restartLevel', level: currentLevel });
    }
    
    else if (data.type === 'createBeam') {
      handleCreateBeamEvent(data.start, data.end);
    }
    
    else if (data.type === 'unfreezeBridge') {
      unfreezeBridge();
    }
    
    else if (data.type === 'deleteBeam') {
      handleDeleteBeamEvent(data.id);
    }
    
    else if (data.type === 'deleteJoint') {
      handleDeleteJointEvent(data.id);
    }
    
    else if (data.type === 'setTempPlatform') {
      handleSetTempPlatform(data);
    }
    
    else if (data.type === 'clearTempPlatform') {
      handleClearTempPlatform();
    }
    
    else if (data.type === 'startDrag') {
      handleStartDragEvent(data.x, data.y);
    }
    
    else if (data.type === 'dragMove') {
      if (activeDragConstraint) {
        helperDragTarget = { x: data.x, y: data.y };
      }
    }
    
    else if (data.type === 'endDrag') {
      handleEndDragEvent();
    }
  }

  // --- Helper (Client) Receiver ---
  if (myRole === 'helper') {
    if (data.type === 'physicsState') {
      unpackPhysicsState(data.state);
    }
    
    else if (data.type === 'bridgeUnfrozen') {
      isBridgeFrozen = false;
      showTemporaryBanner('物理模擬啟動！', '橋樑結構已開始受力。', 2000);
    }
    
    else if (data.type === 'keyCollected') {
      isKeyCollected = true;
      spawnSuccessParticles(600, 140, 30);
      // Remove gate from static platforms representation
      staticPlatforms = staticPlatforms.filter(p => p.x !== 960);
    }
    
    else if (data.type === 'beamBroken') {
      // Visual feedback for Helper
      spawnBreakParticles(data.x, data.y, 25);
      showTemporaryBanner('樑木斷裂！', '結構受力過大或失去平衡。', 1500);
    }
    
    else if (data.type === 'restartLevel') {
      loadLevel(data.level);
    }
    
    else if (data.type === 'playerDied') {
      showStatusBanner('挑戰失敗！', '控制者掉落深淵，請按 R 鍵重玩');
      spawnBreakParticles(data.x, data.y, 40);
    }
    
    else if (data.type === 'levelComplete') {
      showSuccessBanner(`關卡 ${data.level} 完成！`, '正在載入下一關...');
      spawnSuccessParticles(exitDoor.x, exitDoor.y, 50);
    }
    
    else if (data.type === 'gameWon') {
      showSuccessBanner('完美通關！', '恭喜！你們完成所有關卡挑戰。');
      spawnSuccessParticles(exitDoor.x, exitDoor.y, 100);
    }
  }
});

// Helper: Package physics state to emit (Runner -> Helper)
function emitPhysicsState() {
  if (myRole !== 'runner') return;

  const state = {
    player: {
      x: playerBody ? playerBody.position.x : 0,
      y: playerBody ? playerBody.position.y : 0,
      vx: playerBody ? playerBody.velocity.x : 0,
      vy: playerBody ? playerBody.velocity.y : 0
    },
    joints: joints.map(j => ({
      id: j.id,
      x: j.body.position.x,
      y: j.body.position.y
    })),
    beams: beams.map(b => {
      // Calculate current length vs original to find stress
      const posA = b.constraintA.bodyA.position;
      const posB = b.constraintB.bodyA.position;
      const curLength = Math.hypot(posA.x - posB.x, posA.y - posB.y);
      const stress = Math.abs(curLength - b.originalLength) / b.originalLength;
      
      return {
        id: b.id,
        x1: posA.x,
        y1: posA.y,
        x2: posB.x,
        y2: posB.y,
        stress: stress
      };
    })
  };

  if (currentLevel === 2) {
    state.slingshot = {
      cradleX: slingshotCradle.position.x,
      cradleY: slingshotCradle.position.y,
      cradleAngle: slingshotCradle.angle,
      isDragged: activeDragConstraint !== null,
      dragX: helperDragTarget ? helperDragTarget.x : 0,
      dragY: helperDragTarget ? helperDragTarget.y : 0
    };
  }
  
  if (currentLevel === 3) {
    state.tempPlatform = tempPlatformCoords;
  }

  socket.emit('gameEvent', {
    type: 'physicsState',
    state: state
  });
}

// Helper: Unpack received physics state (Helper side)
function unpackPhysicsState(state) {
  if (!playerBody) {
    playerBody = { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } };
  }
  playerBody.position.x = state.player.x;
  playerBody.position.y = state.player.y;
  playerBody.velocity.x = state.player.vx;
  playerBody.velocity.y = state.player.vy;

  joints = state.joints;
  beams = state.beams;

  if (currentLevel === 2 && state.slingshot) {
    if (!slingshotCradle) {
      slingshotCradle = { position: { x: 0, y: 0 }, angle: 0 };
    }
    slingshotCradle.position.x = state.slingshot.cradleX;
    slingshotCradle.position.y = state.slingshot.cradleY;
    slingshotCradle.angle = state.slingshot.cradleAngle;
    
    isDraggingSlingshot = state.slingshot.isDragged;
    if (isDraggingSlingshot) {
      slingshotDragPoint = { x: state.slingshot.dragX, y: state.slingshot.dragY };
    }
  }
  
  if (currentLevel === 3) {
    tempPlatform = state.tempPlatform;
  }
}

// Runner: Physics handler for creating a beam from Helper
function handleCreateBeamEvent(start, end) {
  if (beams.length >= MAX_BEAMS) return;
  let startBody = null;
  let endBody = null;
  let startCoord = { x: 0, y: 0 };
  let endCoord = { x: 0, y: 0 };
  let nodeAId = 'static';
  let nodeBId = 'static';

  // 1. Resolve start
  if (start.type === 'anchor') {
    const anchor = anchors.find(a => a.id === start.id);
    if (anchor) {
      startCoord = { x: anchor.x, y: anchor.y };
    } else {
      startCoord = { x: start.x, y: start.y };
    }
    startBody = null;
    nodeAId = 'static';
  } else if (start.type === 'joint') {
    const joint = joints.find(j => j.id === start.id);
    if (joint) {
      startBody = joint.body;
      startCoord = { x: joint.body.position.x, y: joint.body.position.y };
      nodeAId = joint.id;
    } else {
      // Fallback: create a new joint if it disappeared
      const jointBody = Bodies.circle(start.x, start.y, 8, {
        isStatic: isBridgeFrozen,
        friction: 0.5,
        density: 0.001,
        collisionFilter: {
          category: CAT_JOINT,
          mask: 1
        }
      });
      const jointId = start.id || ('j_' + Math.random().toString(36).substr(2, 9));
      joints.push({ id: jointId, body: jointBody });
      World.add(world, jointBody);
      startBody = jointBody;
      startCoord = { x: start.x, y: start.y };
      nodeAId = jointId;
    }
  } else {
    // Free point in air
    const jointBody = Bodies.circle(start.x, start.y, 8, {
      isStatic: isBridgeFrozen,
      friction: 0.5,
      density: 0.001,
      collisionFilter: {
        category: CAT_JOINT,
        mask: 1
      }
    });
    const jointId = 'j_' + Math.random().toString(36).substr(2, 9);
    joints.push({ id: jointId, body: jointBody });
    World.add(world, jointBody);
    startBody = jointBody;
    startCoord = { x: start.x, y: start.y };
    nodeAId = jointId;
  }

  // 2. Resolve end
  if (end.type === 'anchor') {
    const anchor = anchors.find(a => a.id === end.id);
    if (anchor) {
      endCoord = { x: anchor.x, y: anchor.y };
    } else {
      endCoord = { x: end.x, y: end.y };
    }
    endBody = null;
    nodeBId = 'static';
  } else if (end.type === 'joint') {
    const joint = joints.find(j => j.id === end.id);
    if (joint) {
      endBody = joint.body;
      endCoord = { x: joint.body.position.x, y: joint.body.position.y };
      nodeBId = joint.id;
    } else {
      // Fallback
      const jointBody = Bodies.circle(end.x, end.y, 8, {
        isStatic: isBridgeFrozen,
        friction: 0.5,
        density: 0.001,
        collisionFilter: {
          category: CAT_JOINT,
          mask: 1
        }
      });
      const jointId = end.id || ('j_' + Math.random().toString(36).substr(2, 9));
      joints.push({ id: jointId, body: jointBody });
      World.add(world, jointBody);
      endBody = jointBody;
      endCoord = { x: end.x, y: end.y };
      nodeBId = jointId;
    }
  } else {
    // Free point in air
    const jointBody = Bodies.circle(end.x, end.y, 8, {
      isStatic: isBridgeFrozen,
      friction: 0.5,
      density: 0.001,
      collisionFilter: {
        category: CAT_JOINT,
        mask: 1
      }
    });
    const jointId = 'j_' + Math.random().toString(36).substr(2, 9);
    joints.push({ id: jointId, body: jointBody });
    World.add(world, jointBody);
    endBody = jointBody;
    endCoord = { x: end.x, y: end.y };
    nodeBId = jointId;
  }

  // Helper function to resolve body object
  function resolveBody(snapObj, pos) {
    if (snapObj) return snapObj;
    // Create a static weld circle body
    const staticWeld = Bodies.circle(pos.x, pos.y, 4, {
      isStatic: true,
      isSensor: true,
      collisionFilter: {
        category: CAT_JOINT,
        mask: 0 // Do not collide with anything
      }
    });
    World.add(world, staticWeld);
    return staticWeld;
  }

  const finalStartBody = resolveBody(startBody, startCoord);
  const finalEndBody = resolveBody(endBody, endCoord);

  // Compute beam dimensions
  const dx = finalEndBody.position.x - finalStartBody.position.x;
  const dy = finalEndBody.position.y - finalStartBody.position.y;
  const length = Math.hypot(dx, dy);
  
  if (length < 20 || length > 220) return; // Prevent invalid length

  const angle = Math.atan2(dy, dx);
  const midX = (finalStartBody.position.x + finalEndBody.position.x) / 2;
  const midY = (finalStartBody.position.y + finalEndBody.position.y) / 2;

  // Create physical solid beam body (so character can walk on it)
  const beamBody = Bodies.rectangle(midX, midY, length - 12, 10, {
    angle: angle,
    friction: 0.6,
    density: 0.0005,
    collisionFilter: {
      category: CAT_BEAM,
      mask: 1 // Collides with platforms and player (default category 1)
    }
  });
  World.add(world, beamBody);

  // Weld constraints: connect endpoints to joints
  const constraintA = Constraint.create({
    bodyA: finalStartBody,
    bodyB: beamBody,
    pointB: { x: -length/2 + 6, y: 0 },
    stiffness: 0.95,
    length: 0
  });

  const constraintB = Constraint.create({
    bodyA: finalEndBody,
    bodyB: beamBody,
    pointB: { x: length/2 - 6, y: 0 },
    stiffness: 0.95,
    length: 0
  });

  World.add(world, [constraintA, constraintB]);

  const beamId = 'b_' + Math.random().toString(36).substr(2, 9);
  beams.push({
    id: beamId,
    body: beamBody,
    constraintA: constraintA,
    constraintB: constraintB,
    nodeAId: nodeAId,
    nodeBId: nodeBId,
    originalLength: length
  });

  spawnSuccessParticles(midX, midY, 8);
}

// Runner: Physics handler for deleting a beam
function handleDeleteBeamEvent(beamId) {
  if (myRole !== 'runner') return;
  const idx = beams.findIndex(b => b.id === beamId);
  if (idx !== -1) {
    const b = beams[idx];
    World.remove(world, b.body);
    World.remove(world, b.constraintA);
    World.remove(world, b.constraintB);
    spawnBreakParticles(b.body.position.x, b.body.position.y, 10);
    beams.splice(idx, 1);
    console.log('Beam deleted:', beamId);
  }
}

// Runner: Physics handler for deleting a joint (and connected beams)
function handleDeleteJointEvent(jointId) {
  if (myRole !== 'runner') return;
  
  // 1. Delete all beams connected to this joint
  const connectedBeams = beams.filter(b => b.nodeAId === jointId || b.nodeBId === jointId);
  connectedBeams.forEach(b => {
    handleDeleteBeamEvent(b.id);
  });
  
  // 2. Delete the joint itself
  const idx = joints.findIndex(j => j.id === jointId);
  if (idx !== -1) {
    const j = joints[idx];
    World.remove(world, j.body);
    spawnBreakParticles(j.body.position.x, j.body.position.y, 8);
    joints.splice(idx, 1);
    console.log('Joint deleted:', jointId);
  }
}

// Runner: Physics handler for Level 3 temporary holographic platform
function handleSetTempPlatform(data) {
  if (myRole !== 'runner') return;
  
  const dx = data.x2 - data.x1;
  const dy = data.y2 - data.y1;
  const length = Math.max(20, Math.hypot(dx, dy));
  const angle = Math.atan2(dy, dx);
  const midX = (data.x1 + data.x2) / 2;
  const midY = (data.y1 + data.y2) / 2;
  
  if (tempPlatformBody) {
    World.remove(world, tempPlatformBody);
  }
  
  tempPlatformBody = Bodies.rectangle(midX, midY, length, 14, {
    isStatic: true,
    friction: 0.8,
    angle: angle,
    collisionFilter: {
      category: 1,
      mask: 1
    }
  });
  World.add(world, tempPlatformBody);
  
  tempPlatformCoords = { x1: data.x1, y1: data.y1, x2: data.x2, y2: data.y2 };
}

// Runner: Physics handler for clearing temporary platform
function handleClearTempPlatform() {
  if (myRole !== 'runner') return;
  if (tempPlatformBody) {
    World.remove(world, tempPlatformBody);
    tempPlatformBody = null;
  }
  tempPlatformCoords = null;
}

// Runner: Physics handler for Slingshot Drag Start
function handleStartDragEvent(x, y) {
  if (myRole !== 'runner' || currentLevel !== 2) return;
  if (activeDragConstraint) return; // Already dragging

  // Drag target
  helperDragTarget = { x, y };

  // Create drag constraint attached to slingshot cradle
  activeDragConstraint = Constraint.create({
    pointA: helperDragTarget,
    bodyB: slingshotCradle,
    pointB: { x: 0, y: 0 },
    stiffness: 0.08,
    length: 0
  });
  
  World.add(world, activeDragConstraint);
}

// Runner: Physics handler for Slingshot Drag Release
function handleEndDragEvent() {
  if (myRole !== 'runner' || currentLevel !== 2) return;
  if (!activeDragConstraint) return;

  World.remove(world, activeDragConstraint);
  activeDragConstraint = null;
  helperDragTarget = null;
}

// ==========================================================================
// 4. Mouse Input Drawing (Helper Side UI)
// ==========================================================================

// Utility: Calculate shortest distance from point (x,y) to line segment (x1,y1)-(x2,y2)
function getDistanceToSegment(x, y, x1, y1, x2, y2) {
  const A = x - x1;
  const B = y - y1;
  const C = x2 - x1;
  const D = y2 - y1;

  const dot = A * C + B * D;
  const lenSq = C * C + D * D;
  let param = -1;
  if (lenSq !== 0) param = dot / lenSq;

  let xx, yy;
  if (param < 0) {
    xx = x1;
    yy = y1;
  } else if (param > 1) {
    xx = x2;
    yy = y2;
  } else {
    xx = x1 + param * C;
    yy = y1 + param * D;
  }

  const dx = x - xx;
  const dy = y - yy;
  return Math.hypot(dx, dy);
}

function handleMouseDown(e) {
  if (!isGameActive || myRole !== 'helper') return;
  
  // Calculate relative coordinates matching the V_WIDTH / V_HEIGHT
  const rect = canvas.getBoundingClientRect();
  const mouseX = ((e.clientX - rect.left) / rect.width) * V_WIDTH;
  const mouseY = ((e.clientY - rect.top) / rect.height) * V_HEIGHT;

  // Right click deletion for Level 1
  if (e.button === 2) {
    if (currentLevel === 1) {
      const clickDist = 18;
      
      // 1. Try to delete joint
      const jointToDelete = joints.find(j => {
        const jX = j.body ? j.body.position.x : j.x;
        const jY = j.body ? j.body.position.y : j.y;
        return Math.hypot(mouseX - jX, mouseY - jY) < clickDist;
      });
      if (jointToDelete) {
        socket.emit('gameEvent', { type: 'deleteJoint', id: jointToDelete.id });
        return;
      }
      
      // 2. Try to delete beam
      const beamToDelete = beams.find(b => {
        return getDistanceToSegment(mouseX, mouseY, b.x1, b.y1, b.x2, b.y2) < 14;
      });
      if (beamToDelete) {
        socket.emit('gameEvent', { type: 'deleteBeam', id: beamToDelete.id });
        return;
      }
    }
    return;
  }

  if (currentLevel === 1) {
    if (beams.length >= MAX_BEAMS) {
      showTemporaryBanner('已達木樑上限！', '請按 R 鍵重玩以重新設計結構。', 2000);
      return;
    }
    // Start drawing beam
    // Snap starting point if close to anchor or joint
    const snap = getSnapTarget(mouseX, mouseY);
    drawStartPoint = snap || { type: 'free', x: mouseX, y: mouseY };
    drawCurrentPoint = { x: mouseX, y: mouseY };
    isDrawingBeam = true;
  }
  
  else if (currentLevel === 2) {
    // Check if clicked close to the slingshot cradle
    if (slingshotCradle) {
      const dist = Math.hypot(mouseX - slingshotCradle.position.x, mouseY - slingshotCradle.position.y);
      if (dist < 50) {
        isDraggingSlingshot = true;
        slingshotDragPoint = { x: mouseX, y: mouseY };
        socket.emit('gameEvent', { type: 'startDrag', x: mouseX, y: mouseY });
      }
    }
  }
  
  else if (currentLevel === 3) {
    isDrawingTempPlatform = true;
    tempPlatformStart = { x: mouseX, y: mouseY };
    tempPlatformCurrent = { x: mouseX, y: mouseY };
  }
}

function handleMouseMove(e) {
  if (!isGameActive || myRole !== 'helper') return;
  
  const rect = canvas.getBoundingClientRect();
  const mouseX = ((e.clientX - rect.left) / rect.width) * V_WIDTH;
  const mouseY = ((e.clientY - rect.top) / rect.height) * V_HEIGHT;

  if (currentLevel === 1 && isDrawingBeam) {
    drawCurrentPoint = { x: mouseX, y: mouseY };
  }
  
  else if (currentLevel === 2 && isDraggingSlingshot) {
    // Clamp dragging range so they don't drag infinitely
    const clampRadius = 150;
    const originX = 250; // Slingshot center origin
    const originY = 460;
    
    let dx = mouseX - originX;
    let dy = mouseY - originY;
    const distance = Math.hypot(dx, dy);

    if (distance > clampRadius) {
      dx = (dx / distance) * clampRadius;
      dy = (dy / distance) * clampRadius;
    }
    
    const dragX = originX + dx;
    const dragY = originY + dy;
    
    slingshotDragPoint = { x: dragX, y: dragY };
    socket.emit('gameEvent', { type: 'dragMove', x: dragX, y: dragY });
  }
  
  else if (currentLevel === 3 && isDrawingTempPlatform) {
    tempPlatformCurrent = { x: mouseX, y: mouseY };
    let dx = mouseX - tempPlatformStart.x;
    let dy = mouseY - tempPlatformStart.y;
    let length = Math.hypot(dx, dy);
    const maxLength = 108;
    if (length > maxLength) {
      dx = (dx / length) * maxLength;
      dy = (dy / length) * maxLength;
    }
    socket.emit('gameEvent', {
      type: 'setTempPlatform',
      x1: tempPlatformStart.x,
      y1: tempPlatformStart.y,
      x2: tempPlatformStart.x + dx,
      y2: tempPlatformStart.y + dy
    });
  }
}

function handleMouseUp(e) {
  if (!isGameActive || myRole !== 'helper') return;

  if (currentLevel === 1 && isDrawingBeam) {
    isDrawingBeam = false;
    
    // Snap end point if close to anchor or joint
    const snap = getSnapTarget(drawCurrentPoint.x, drawCurrentPoint.y);
    const finalEnd = snap || { type: 'free', x: drawCurrentPoint.x, y: drawCurrentPoint.y };
    
    const length = Math.hypot(finalEnd.x - drawStartPoint.x, finalEnd.y - drawStartPoint.y);
    
    // Validate beam lengths (minimum 25, maximum 220)
    if (length > 25 && length < 220) {
      socket.emit('gameEvent', {
        type: 'createBeam',
        start: drawStartPoint,
        end: finalEnd
      });
    }
    drawStartPoint = null;
    drawCurrentPoint = null;
  }
  
  else if (currentLevel === 2 && isDraggingSlingshot) {
    isDraggingSlingshot = false;
    slingshotDragPoint = null;
    socket.emit('gameEvent', { type: 'endDrag' });
  }
  else if (currentLevel === 3 && isDrawingTempPlatform) {
    isDrawingTempPlatform = false;
    tempPlatformStart = null;
    tempPlatformCurrent = null;
    socket.emit('gameEvent', { type: 'clearTempPlatform' });
  }
}

// Touch event support for Helper on Mobile
function getTouchPos(e) {
  if (!e.touches || e.touches.length === 0) return null;
  const touch = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((touch.clientX - rect.left) / rect.width) * V_WIDTH,
    y: ((touch.clientY - rect.top) / rect.height) * V_HEIGHT
  };
}

function handleTouchStart(e) {
  if (!isGameActive || myRole !== 'helper') return;
  e.preventDefault();
  
  const pos = getTouchPos(e);
  if (!pos) return;

  if (currentLevel === 1) {
    if (beams.length >= MAX_BEAMS) {
      showTemporaryBanner('已達木樑上限！', '請按 R 鍵重玩以重新設計結構。', 2000);
      return;
    }
    const snap = getSnapTarget(pos.x, pos.y);
    drawStartPoint = snap || { type: 'free', x: pos.x, y: pos.y };
    drawCurrentPoint = { x: pos.x, y: pos.y };
    isDrawingBeam = true;
  } else if (currentLevel === 2) {
    if (slingshotCradle) {
      const dist = Math.hypot(pos.x - slingshotCradle.position.x, pos.y - slingshotCradle.position.y);
      if (dist < 60) {
        isDraggingSlingshot = true;
        slingshotDragPoint = { x: pos.x, y: pos.y };
        socket.emit('gameEvent', { type: 'startDrag', x: pos.x, y: pos.y });
      }
    }
  } else if (currentLevel === 3) {
    isDrawingTempPlatform = true;
    tempPlatformStart = { x: pos.x, y: pos.y };
    tempPlatformCurrent = { x: pos.x, y: pos.y };
  }
}

function handleTouchMove(e) {
  if (!isGameActive || myRole !== 'helper') return;
  e.preventDefault();
  
  const pos = getTouchPos(e);
  if (!pos) return;

  if (currentLevel === 1 && isDrawingBeam) {
    drawCurrentPoint = { x: pos.x, y: pos.y };
  } else if (currentLevel === 2 && isDraggingSlingshot) {
    const clampRadius = 150;
    const originX = 250;
    const originY = 460;
    
    let dx = pos.x - originX;
    let dy = pos.y - originY;
    const distance = Math.hypot(dx, dy);

    if (distance > clampRadius) {
      dx = (dx / distance) * clampRadius;
      dy = (dy / distance) * clampRadius;
    }
    
    const dragX = originX + dx;
    const dragY = originY + dy;
    
    slingshotDragPoint = { x: dragX, y: dragY };
    socket.emit('gameEvent', { type: 'dragMove', x: dragX, y: dragY });
  } else if (currentLevel === 3 && isDrawingTempPlatform) {
    tempPlatformCurrent = { x: pos.x, y: pos.y };
    let dx = pos.x - tempPlatformStart.x;
    let dy = pos.y - tempPlatformStart.y;
    let length = Math.hypot(dx, dy);
    const maxLength = 108;
    if (length > maxLength) {
      dx = (dx / length) * maxLength;
      dy = (dy / length) * maxLength;
    }
    socket.emit('gameEvent', {
      type: 'setTempPlatform',
      x1: tempPlatformStart.x,
      y1: tempPlatformStart.y,
      x2: tempPlatformStart.x + dx,
      y2: tempPlatformStart.y + dy
    });
  }
}

function handleTouchEnd(e) {
  if (!isGameActive || myRole !== 'helper') return;

  if (currentLevel === 1 && isDrawingBeam) {
    isDrawingBeam = false;
    
    let touchEnd = drawCurrentPoint;
    if (e.changedTouches && e.changedTouches.length > 0) {
      const touch = e.changedTouches[0];
      const rect = canvas.getBoundingClientRect();
      touchEnd = {
        x: ((touch.clientX - rect.left) / rect.width) * V_WIDTH,
        y: ((touch.clientY - rect.top) / rect.height) * V_HEIGHT
      };
    }
    
    if (touchEnd) {
      const snap = getSnapTarget(touchEnd.x, touchEnd.y);
      const finalEnd = snap || { type: 'free', x: touchEnd.x, y: touchEnd.y };
      const length = Math.hypot(finalEnd.x - drawStartPoint.x, finalEnd.y - drawStartPoint.y);
      
      if (length > 25 && length < 220) {
        socket.emit('gameEvent', {
          type: 'createBeam',
          start: drawStartPoint,
          end: finalEnd
        });
      }
    }
    drawStartPoint = null;
    drawCurrentPoint = null;
  } else if (currentLevel === 2 && isDraggingSlingshot) {
    isDraggingSlingshot = false;
    slingshotDragPoint = null;
    socket.emit('gameEvent', { type: 'endDrag' });
  } else if (currentLevel === 3 && isDrawingTempPlatform) {
    isDrawingTempPlatform = false;
    tempPlatformStart = null;
    tempPlatformCurrent = null;
    socket.emit('gameEvent', { type: 'clearTempPlatform' });
  }
}

// Setup virtual controls on mobile landscape
function setupVirtualControls() {
  const btnLeft = document.getElementById('btn-left');
  const btnRight = document.getElementById('btn-right');
  const btnJump = document.getElementById('btn-jump');
  
  // Left button touch events
  btnLeft.addEventListener('touchstart', (e) => {
    e.preventDefault();
    keys.a = true;
    keys.ArrowLeft = true;
  }, { passive: false });
  
  btnLeft.addEventListener('touchend', (e) => {
    e.preventDefault();
    keys.a = false;
    keys.ArrowLeft = false;
  }, { passive: false });
  
  btnLeft.addEventListener('touchcancel', (e) => {
    e.preventDefault();
    keys.a = false;
    keys.ArrowLeft = false;
  }, { passive: false });

  // Right button touch events
  btnRight.addEventListener('touchstart', (e) => {
    e.preventDefault();
    keys.d = true;
    keys.ArrowRight = true;
  }, { passive: false });
  
  btnRight.addEventListener('touchend', (e) => {
    e.preventDefault();
    keys.d = false;
    keys.ArrowRight = false;
  }, { passive: false });
  
  btnRight.addEventListener('touchcancel', (e) => {
    e.preventDefault();
    keys.d = false;
    keys.ArrowRight = false;
  }, { passive: false });

  // Jump button touch events
  btnJump.addEventListener('touchstart', (e) => {
    e.preventDefault();
    keys.Space = true;
  }, { passive: false });
  
  btnJump.addEventListener('touchend', (e) => {
    e.preventDefault();
    keys.Space = false;
  }, { passive: false });
  
  btnJump.addEventListener('touchcancel', (e) => {
    e.preventDefault();
    keys.Space = false;
  }, { passive: false });
}

// Snapping algorithm for Helper (ID-based)
function getSnapTarget(x, y) {
  const snapDist = 28;
  
  // 1. Check Anchors
  for (const anchor of anchors) {
    if (Math.hypot(x - anchor.x, y - anchor.y) < snapDist) {
      return { type: 'anchor', id: anchor.id, x: anchor.x, y: anchor.y };
    }
  }
  // 2. Check Joints
  for (const joint of joints) {
    const jX = joint.body ? joint.body.position.x : joint.x;
    const jY = joint.body ? joint.body.position.y : joint.y;
    if (Math.hypot(x - jX, y - jY) < snapDist) {
      return { type: 'joint', id: joint.id, x: jX, y: jY };
    }
  }
  return null;
}

// ==========================================================================
// 5. Game Loop & Physics Rendering
// ==========================================================================

// Double jump trail tracking
let playerTrail = [];

function drawLoop() {
  if (!isGameActive) return;

  // Update HUD Title dynamically to show beam limit if in Level 1
  if (currentLevel === 1) {
    const txt = `關卡 1: 結構工程學橋樑 (材料: ${beams.length}/${MAX_BEAMS})`;
    if (hudLevelTitle.textContent !== txt) {
      hudLevelTitle.textContent = txt;
    }
  } else if (currentLevel === 2) {
    const txt = '關卡 2: 彈弓發射飛人';
    if (hudLevelTitle.textContent !== txt) {
      hudLevelTitle.textContent = txt;
    }
  } else if (currentLevel === 3) {
    const txt = '關卡 3: 合作懸空躍進';
    if (hudLevelTitle.textContent !== txt) {
      hudLevelTitle.textContent = txt;
    }
  }

  // 1. Update Physics Engine (Runner Host only)
  if (myRole === 'runner') {
    // Apply keyboard controls to player
    updatePlayerControls();
    
    // Step Matter.js
    Engine.update(engine, 1000 / 60);

    // Limit Runner speed
    if (playerBody) {
      const maxSpeed = 10;
      if (playerBody.velocity.x > maxSpeed) Body.setVelocity(playerBody, { x: maxSpeed, y: playerBody.velocity.y });
      if (playerBody.velocity.x < -maxSpeed) Body.setVelocity(playerBody, { x: -maxSpeed, y: playerBody.velocity.y });
    }

    // Level 1 structural engineering checks: Overloaded Beam Breakages!
    if (currentLevel === 1) {
      checkBridgeStressAndSnapping();
    }

    // Level 2 Drag Constraint Updates
    if (currentLevel === 2 && activeDragConstraint && helperDragTarget) {
      activeDragConstraint.pointA = helperDragTarget;
    }

    // Check Win and Loss triggers
    checkGameProgressAndBoundaries();

    // Broadcast positions to Helper
    emitPhysicsState();
  }

  // 2. Clear Screen & Draw Custom Scene
  ctx.fillStyle = '#060609';
  ctx.fillRect(0, 0, V_WIDTH, V_HEIGHT);
  
  drawEnvironmentGrid();
  drawPlatforms();
  drawAnchors();
  drawBeams();
  drawTempPlatform();
  drawSlingshot();
  drawKey();
  drawDoor();
  drawPlayer();
  drawDrawingPreviews();
  updateAndDrawParticles();

  requestAnimationFrame(drawLoop);
}

// Runner Control movements
function updatePlayerControls() {
  if (!playerBody) return;

  let moveX = 0;
  const speed = 2.5;
  const jumpForce = 12.5;

  if (keys.a || keys.ArrowLeft) moveX = -speed;
  if (keys.d || keys.ArrowRight) moveX = speed;

  // Apply horizontal force
  if (moveX !== 0) {
    Body.setVelocity(playerBody, { x: moveX, y: playerBody.velocity.y });
  } else {
    // Friction damping when not pressing keys
    Body.setVelocity(playerBody, { x: playerBody.velocity.x * 0.85, y: playerBody.velocity.y });
  }

  // Jump control
  if (keys.Space && playerGrounded) {
    Body.setVelocity(playerBody, { x: playerBody.velocity.x, y: -jumpForce });
    playerGrounded = false;
    keys.Space = false; // Prevent holding button to continuous jump
    
    // Spawn jump dust particles
    spawnSuccessParticles(playerBody.position.x, playerBody.position.y + 18, 8);
  }
}

// Unfreeze bridge physics simulation (Runner only, synced to Helper)
function unfreezeBridge() {
  if (!isBridgeFrozen) return;
  isBridgeFrozen = false;
  
  // Unfreeze all physical joint bodies on host
  joints.forEach(j => {
    if (j.body) {
      Body.setStatic(j.body, false);
    }
  });
  
  // Notify Helper client that bridge is unfrozen
  socket.emit('gameEvent', { type: 'bridgeUnfrozen' });
  showTemporaryBanner('物理模擬啟動！', '橋樑結構已開始受力。', 2000);
  console.log('Bridge unfrozen! Physics simulation active.');
}

// Checking Bridge structural safety & snapping overloaded joints (Runner only)
function checkBridgeStressAndSnapping() {
  if (myRole !== 'runner') return;

  const brokeBeamsIndices = [];

  for (let i = 0; i < beams.length; i++) {
    const b = beams[i];
    const posA = b.constraintA.bodyA.position;
    const posB = b.constraintB.bodyA.position;
    
    const curLength = Math.hypot(posA.x - posB.x, posA.y - posB.y);
    const stress = Math.abs(curLength - b.originalLength) / b.originalLength;

    // Critical stress: snap the beam constraint!
    if (stress > 0.09) {
      brokeBeamsIndices.push(i);
    }
  }

  // Remove broken beams
  for (let idx of brokeBeamsIndices.reverse()) {
    const b = beams[idx];
    
    // Remove from world
    World.remove(world, b.body);
    World.remove(world, b.constraintA);
    World.remove(world, b.constraintB);

    // Visual particles
    const midX = b.body.position.x;
    const midY = b.body.position.y;
    spawnBreakParticles(midX, midY, 20);

    // Relay to helper
    socket.emit('gameEvent', {
      type: 'beamBroken',
      x: midX,
      y: midY
    });

    // Remove from array
    beams.splice(idx, 1);
    console.log('Beam snapped due to extreme tension!');

    // Show banner on host
    showTemporaryBanner('樑木斷裂！', '結構受力過大或失去平衡。', 1500);
  }

  // Prune unused floating joints:
  // If a joint is not connected to ANY active beam, it falls down but we can also delete it to clear memory.
  // We can let them stay as debris for physics fun, or delete them if they fall into pit.
}

// Checking Win/Loss/Death triggers (Runner only)
function checkGameProgressAndBoundaries() {
  if (myRole !== 'runner') return;
  if (isLevelCompleted) return;

  // 1. Loss: Player falls into pit (lava)
  if (playerBody && playerBody.position.y > V_HEIGHT - 20) {
    isLevelCompleted = true;
    socket.emit('gameEvent', {
      type: 'playerDied',
      x: playerBody.position.x,
      y: playerBody.position.y
    });
    
    spawnBreakParticles(playerBody.position.x, playerBody.position.y, 40);
    showStatusBanner('挑戰失敗！', '控制者掉落深淵，請按 R 鍵重玩');
    
    // Delete player body to stop physics
    World.remove(world, playerBody);
    playerBody = null;
    return;
  }

  // 2. Win: Player touches the Exit Portal / Door
  if (playerBody) {
    const distToDoor = Math.hypot(
      playerBody.position.x - exitDoor.x,
      playerBody.position.y - exitDoor.y
    );

    if (distToDoor < 45) {
      isLevelCompleted = true;
      
      // If Level 1 is complete -> transition to Level 2 after delay
      if (currentLevel === 1) {
        socket.emit('gameEvent', { type: 'levelComplete', level: 1 });
        spawnSuccessParticles(exitDoor.x, exitDoor.y, 50);
        showSuccessBanner('關卡 1 完成！', '正在載入下一關...');
        
        setTimeout(() => {
          currentLevel = 2;
          loadLevel(2);
          socket.emit('gameEvent', { type: 'restartLevel', level: 2 });
        }, 3000);
      }
      // If Level 2 is complete -> transition to Level 3 after delay
      else if (currentLevel === 2) {
        socket.emit('gameEvent', { type: 'levelComplete', level: 2 });
        spawnSuccessParticles(exitDoor.x, exitDoor.y, 50);
        showSuccessBanner('關卡 2 完成！', '正在載入下一關...');
        
        setTimeout(() => {
          currentLevel = 3;
          loadLevel(3);
          socket.emit('gameEvent', { type: 'restartLevel', level: 3 });
        }, 3000);
      }
      // If Level 3 is complete -> Game Win!
      else if (currentLevel === 3) {
        socket.emit('gameEvent', { type: 'gameWon' });
        spawnSuccessParticles(exitDoor.x, exitDoor.y, 100);
        showSuccessBanner('完美通關！', '恭喜！你們完成所有關卡挑戰。');
      }
    }
  }
}

// ==========================================================================
// 6. Custom Glowing Canvas Renderer
// ==========================================================================

// Draw grids on canvas background
function drawEnvironmentGrid() {
  // Poly Bridge blue-purple graph background for Level 1
  if (currentLevel === 1) {
    ctx.fillStyle = '#9494ab';
    ctx.fillRect(0, 0, V_WIDTH, V_HEIGHT);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.07)';
  } else {
    ctx.fillStyle = '#060609';
    ctx.fillRect(0, 0, V_WIDTH, V_HEIGHT);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.02)';
  }
  
  ctx.lineWidth = 1;
  const size = 40; // smaller grid for drafting feel
  for (let x = 0; x < V_WIDTH; x += size) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, V_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y < V_HEIGHT; y += size) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(V_WIDTH, y);
    ctx.stroke();
  }

  // Draw red/black river boundary at the bottom
  if (currentLevel === 2) {
    const lavaGlow = ctx.createLinearGradient(0, V_HEIGHT - 35, 0, V_HEIGHT);
    lavaGlow.addColorStop(0, 'rgba(255, 51, 102, 0)');
    lavaGlow.addColorStop(0.3, 'rgba(255, 51, 102, 0.15)');
    lavaGlow.addColorStop(1, 'rgba(255, 51, 102, 0.5)');
    
    ctx.fillStyle = lavaGlow;
    ctx.fillRect(0, V_HEIGHT - 35, V_WIDTH, 35);
    
    ctx.strokeStyle = '#ff3366';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, V_HEIGHT - 5);
    ctx.lineTo(V_WIDTH, V_HEIGHT - 5);
    ctx.stroke();
  } else {
    // In Level 1, draw a soft warning river boundary
    ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
    ctx.fillRect(0, V_HEIGHT - 30, V_WIDTH, 30);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, V_HEIGHT - 30);
    ctx.lineTo(V_WIDTH, V_HEIGHT - 30);
    ctx.stroke();
  }
}

// Draw platforms with futuristic glowing outline or Poly Bridge rock style
function drawPlatforms() {
  staticPlatforms.forEach(p => {
    let x, y, w, h;
    
    if (myRole === 'runner') {
      // Physical body coordinates
      x = p.position.x;
      y = p.position.y;
      w = p.bounds.max.x - p.bounds.min.x;
      h = p.bounds.max.y - p.bounds.min.y;
    } else {
      // Mock client representation coordinates
      x = p.x;
      y = p.y;
      w = p.w;
      h = p.h;
    }

    if (currentLevel === 1) {
      // Poly Bridge style solid rock platform
      ctx.fillStyle = '#6b6b7f';
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.strokeStyle = '#4e4e5e';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(x - w / 2, y - h / 2, w, h);
      
      // Draw a line at the top to represent grass/dirt walk path
      ctx.fillStyle = '#4c4c5c';
      ctx.fillRect(x - w / 2, y - h / 2, w, 8);
    } else {
      // Draw Dark Inner Platform
      ctx.fillStyle = '#101017';
      ctx.fillRect(x - w / 2, y - h / 2, w, h);

      // Platform Outer Border with Glowing lines
      ctx.shadowBlur = 10;
      
      // Pink border for normal platforms, red border for Level 2 locked gate
      const isGate = (currentLevel === 2 && w < 30);
      ctx.shadowColor = isGate ? '#ff3366' : '#ff007f';
      ctx.strokeStyle = isGate ? '#ff3366' : '#ff007f';
      ctx.lineWidth = 3;
      ctx.strokeRect(x - w / 2, y - h / 2, w, h);
      ctx.shadowBlur = 0; // Reset
      
      // Tech-style corner markers on platforms
      ctx.fillStyle = isGate ? '#ff3366' : '#ff007f';
      ctx.fillRect(x - w / 2 - 4, y - h / 2 - 4, 8, 8);
      ctx.fillRect(x + w / 2 - 4, y - h / 2 - 4, 8, 8);
    }
  });
}

// Draw static glowing anchor nodes
function drawAnchors() {
  anchors.forEach(a => {
    if (currentLevel === 1) {
      // Poly Bridge style Red Square Anchors
      ctx.fillStyle = '#c83a3a';
      ctx.strokeStyle = '#281c15';
      ctx.lineWidth = 2.5;
      
      ctx.fillRect(a.x - 9, a.y - 9, 18, 18);
      ctx.strokeRect(a.x - 9, a.y - 9, 18, 18);
      
      // Draw inner rivet circle
      ctx.fillStyle = '#f8d030';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.shadowBlur = 15;
      ctx.shadowColor = '#00f2fe';
      
      // Pulse animation based on time
      const pulseRadius = 10 + Math.sin(Date.now() / 150) * 2;
      
      // Draw outer glow ring
      ctx.strokeStyle = 'rgba(0, 242, 254, 0.4)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(a.x, a.y, pulseRadius + 6, 0, Math.PI * 2);
      ctx.stroke();

      // Draw core anchor
      ctx.fillStyle = '#00f2fe';
      ctx.beginPath();
      ctx.arc(a.x, a.y, pulseRadius, 0, Math.PI * 2);
      ctx.fill();
      
      ctx.shadowBlur = 0; // Reset
    }
  });
}

// Draw dynamic joints and wooden structural beams
function drawBeams() {
  // 1. Draw Joints (Nodes)
  joints.forEach(j => {
    const x = j.body ? j.body.position.x : j.x;
    const y = j.body ? j.body.position.y : j.y;
    
    if (currentLevel === 1) {
      // Poly Bridge style Yellow Joints
      ctx.fillStyle = '#f8d030';
      ctx.strokeStyle = '#281c15';
      ctx.lineWidth = 2;
      
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      
      ctx.strokeStyle = '#00f2fe';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
    }
  });

  // 2. Draw Beams (Bridges)
  beams.forEach(b => {
    let x1, y1, x2, y2, stress;
    
    if (myRole === 'runner') {
      const posA = b.constraintA.bodyA.position;
      const posB = b.constraintB.bodyA.position;
      x1 = posA.x;
      y1 = posA.y;
      x2 = posB.x;
      y2 = posB.y;
      
      const curLength = Math.hypot(x2 - x1, y2 - y1);
      stress = Math.abs(curLength - b.originalLength) / b.originalLength;
    } else {
      x1 = b.x1;
      y1 = b.y1;
      x2 = b.x2;
      y2 = b.y2;
      stress = b.stress;
    }

    if (currentLevel === 1) {
      // Poly Bridge style Wooden Plank drawing
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      
      ctx.save();
      ctx.translate(x1, y1);
      ctx.rotate(angle);
      
      // Calculate color based on stress (blend wood brown to bright warning red)
      const clampedStress = Math.min(Math.max(stress, 0), 0.08);
      const stressRatio = clampedStress / 0.08;
      
      const r = Math.floor(180 + stressRatio * 60);
      const g = Math.floor(120 - stressRatio * 75);
      const bColor = Math.floor(70 - stressRatio * 30);
      
      ctx.fillStyle = `rgb(${r}, ${g}, ${bColor})`;
      ctx.strokeStyle = '#2b1c11';
      ctx.lineWidth = 2;
      
      // Draw rectangular plank body
      ctx.fillRect(0, -6, len, 12);
      ctx.strokeRect(0, -6, len, 12);
      
      // Subtle wood grains
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(10, -2); ctx.lineTo(len - 10, -2);
      ctx.moveTo(15, 2); ctx.lineTo(len - 15, 2);
      ctx.stroke();
      
      ctx.restore();
    } else {
      ctx.lineWidth = 8;
      
      // Color interpolated based on tension stress
      // stress goes from 0 to 0.1
      const clampedStress = Math.min(Math.max(stress, 0), 0.08);
      const stressRatio = clampedStress / 0.08; // 0 to 1
      
      // Interpolate Cyan (#00f2fe) to Warning Red (#ff3366)
      const r = Math.floor(0 + stressRatio * 255);
      const g = Math.floor(242 - stressRatio * 191);
      const bColor = Math.floor(254 - stressRatio * 152);
      
      ctx.strokeStyle = `rgb(${r}, ${g}, ${bColor})`;
      
      ctx.shadowBlur = stressRatio > 0.5 ? 12 : 0;
      ctx.shadowColor = '#ff3366';
      
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      
      ctx.shadowBlur = 0; // Reset
    }
  });
}

// Draw Level 3 temporary holographic platform
function drawTempPlatform() {
  if (currentLevel !== 3) return;
  
  let coords = null;
  if (myRole === 'helper' && isDrawingTempPlatform && tempPlatformStart && tempPlatformCurrent) {
    // Local preview for Helper for latency-free dragging
    let dx = tempPlatformCurrent.x - tempPlatformStart.x;
    let dy = tempPlatformCurrent.y - tempPlatformStart.y;
    let length = Math.hypot(dx, dy);
    const maxLength = 108; // 3 player body widths
    if (length > maxLength) {
      dx = (dx / length) * maxLength;
      dy = (dy / length) * maxLength;
    }
    coords = {
      x1: tempPlatformStart.x,
      y1: tempPlatformStart.y,
      x2: tempPlatformStart.x + dx,
      y2: tempPlatformStart.y + dy
    };
  } else {
    // Synced coordinates from Runner host
    coords = tempPlatform;
  }
  
  if (coords) {
    const dx = coords.x2 - coords.x1;
    const dy = coords.y2 - coords.y1;
    const len = Math.max(10, Math.hypot(dx, dy));
    const angle = Math.atan2(dy, dx);
    
    ctx.save();
    ctx.translate(coords.x1, coords.y1);
    ctx.rotate(angle);
    
    // Draw Holographic platform style
    ctx.fillStyle = 'rgba(0, 242, 254, 0.25)'; // Semi-transparent cyan fill
    ctx.strokeStyle = '#00f2fe';
    ctx.lineWidth = 3;
    ctx.shadowBlur = 12;
    ctx.shadowColor = '#00f2fe';
    
    ctx.fillRect(0, -7, len, 14);
    ctx.strokeRect(0, -7, len, 14);
    
    // Draw diagonal tech warning stripes inside
    ctx.shadowBlur = 0; // reset glow for stripes
    ctx.strokeStyle = 'rgba(0, 242, 254, 0.4)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(len - 5, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    
    ctx.restore();
  }
}

// Draw Slingshot elements (Level 2)
function drawSlingshot() {
  if (currentLevel !== 2) return;

  // Draw static post visual pillars
  anchors.forEach(a => {
    ctx.fillStyle = '#181824';
    ctx.fillRect(a.x - 8, a.y, 16, V_HEIGHT - a.y);
    
    ctx.fillStyle = '#ff007f';
    ctx.beginPath();
    ctx.arc(a.x, a.y, 10, 0, Math.PI * 2);
    ctx.fill();
  });

  // Draw elastic rubber bands and cradle
  if (slingshotCradle) {
    const cx = slingshotCradle.position.x;
    const cy = slingshotCradle.position.y;
    const angle = slingshotCradle.angle;

    // Elastic band thickness based on how much it's stretched
    // Origin is at 250, 460
    const stretchDist = Math.hypot(cx - 250, cy - 460);
    const thickness = Math.max(3, 10 - stretchDist / 20);

    ctx.strokeStyle = '#00f2fe';
    ctx.lineWidth = thickness;
    ctx.shadowBlur = 10;
    ctx.shadowColor = 'rgba(0, 242, 254, 0.5)';

    // Band 1: Left Post to Cradle Left
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cradleL_x = cx - 25 * cos;
    const cradleL_y = cy - 25 * sin;
    const cradleR_x = cx + 25 * cos;
    const cradleR_y = cy + 25 * sin;

    ctx.beginPath();
    ctx.moveTo(170, 420);
    ctx.lineTo(cradleL_x, cradleL_y);
    ctx.stroke();

    // Band 2: Right Post to Cradle Right
    ctx.beginPath();
    ctx.moveTo(330, 420);
    ctx.lineTo(cradleR_x, cradleR_y);
    ctx.stroke();

    ctx.shadowBlur = 0;

    // Draw Cradle Box (U-Shape)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    
    ctx.fillStyle = '#222230';
    ctx.strokeStyle = '#00f2fe';
    ctx.lineWidth = 3;
    
    ctx.beginPath();
    // Start at top-left cup rim
    ctx.moveTo(-30, -25);
    // Draw down left outer wall
    ctx.lineTo(-30, 5);
    // Draw across outer bottom
    ctx.lineTo(30, 5);
    // Draw up right outer wall
    ctx.lineTo(30, -25);
    // Draw right wall rim thickness
    ctx.lineTo(20, -25);
    // Draw down inner right wall
    ctx.lineTo(20, -5);
    // Draw across inner bottom
    ctx.lineTo(-20, -5);
    // Draw up inner left wall
    ctx.lineTo(-20, -25);
    ctx.closePath();
    
    ctx.fill();
    ctx.stroke();
    
    ctx.restore();
  }
}

// Draw Level 2 rotating Key
function drawKey() {
  if (currentLevel !== 2 || isKeyCollected) return;

  const keyX = 600;
  const keyY = 140;

  ctx.save();
  ctx.translate(keyX, keyY);
  // Spin animation
  ctx.rotate(Date.now() / 350);

  ctx.shadowBlur = 15;
  ctx.shadowColor = '#ffe600';
  
  // Golden key shape drawing
  ctx.fillStyle = '#ffe600';
  ctx.strokeStyle = '#ffa500';
  ctx.lineWidth = 2;
  
  // Circular ring of key
  ctx.beginPath();
  ctx.arc(-10, 0, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-10, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  
  // Stem of key
  ctx.fillRect(-2, -3, 28, 6);
  // Teeth of key
  ctx.fillRect(14, 3, 5, 8);
  ctx.fillRect(21, 3, 5, 8);
  
  ctx.restore();
  ctx.shadowBlur = 0; // Reset
}

// Draw exit portal door
function drawDoor() {
  if (!exitDoor) return;

  ctx.shadowBlur = 20;
  // Emerald gate green glow
  ctx.shadowColor = '#00f5a0';
  
  // Outer frame
  ctx.strokeStyle = 'rgba(0, 245, 160, 0.4)';
  ctx.lineWidth = 5;
  
  // Draw pulsing arch shape
  const pulseHeight = Math.sin(Date.now() / 200) * 3;
  const yOffset = exitDoor.y - exitDoor.height / 2;
  const xOffset = exitDoor.x - exitDoor.width / 2;
  
  ctx.strokeRect(xOffset - 4, yOffset - 4 - pulseHeight, exitDoor.width + 8, exitDoor.height + 8 + pulseHeight);

  // Inner portal neon green void
  ctx.fillStyle = '#0a1a15';
  ctx.fillRect(xOffset, yOffset - pulseHeight, exitDoor.width, exitDoor.height + pulseHeight);

  // Portal energy swirls (arcs)
  ctx.fillStyle = 'rgba(0, 245, 160, 0.7)';
  const swirlY = yOffset + exitDoor.height / 2;
  ctx.beginPath();
  ctx.arc(exitDoor.x, swirlY, 15 + Math.sin(Date.now() / 100) * 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowBlur = 0; // Reset
}

// Draw Runner character (cute glowing bot)
function drawPlayer() {
  if (!playerBody) return;

  const px = playerBody.position.x;
  const py = playerBody.position.y;
  
  // Motion trail
  playerTrail.push({ x: px, y: py });
  if (playerTrail.length > 8) playerTrail.shift();
  
  playerTrail.forEach((pt, index) => {
    const opacity = (index + 1) / playerTrail.length * 0.15;
    ctx.fillStyle = `rgba(255, 0, 127, ${opacity})`;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 18, 0, Math.PI * 2);
    ctx.fill();
  });

  // Draw player body
  ctx.shadowBlur = 15;
  ctx.shadowColor = '#ff007f';
  ctx.fillStyle = '#ff007f';
  ctx.beginPath();
  ctx.arc(px, py, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Outer glossy white ring
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(px, py, 18, 0, Math.PI * 2);
  ctx.stroke();

  // Face (eyes) looking direction based on velocity
  const velX = playerBody.velocity.x;
  let lookDir = 1; // Right
  if (velX < -0.2) lookDir = -1; // Left
  
  const eyeXOffset = 6 * lookDir;
  const eyeYOffset = -2;

  ctx.fillStyle = '#ffffff';
  // Blinking animation
  const isBlinking = (Math.floor(Date.now() / 200) % 15 === 0);
  if (!isBlinking) {
    ctx.beginPath();
    ctx.arc(px + eyeXOffset - 4, py + eyeYOffset, 3, 0, Math.PI * 2);
    ctx.arc(px + eyeXOffset + 4, py + eyeYOffset, 3, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Flat lines for closed eyes
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px + eyeXOffset - 6, py + eyeYOffset);
    ctx.lineTo(px + eyeXOffset - 2, py + eyeYOffset);
    ctx.moveTo(px + eyeXOffset + 2, py + eyeYOffset);
    ctx.lineTo(px + eyeXOffset + 6, py + eyeYOffset);
    ctx.stroke();
  }
}

// Draw mouse-drag paths on Helper's screen
function drawDrawingPreviews() {
  if (myRole !== 'helper') return;

  // Level 1: Draw Preview Line
  if (currentLevel === 1 && isDrawingBeam && drawStartPoint && drawCurrentPoint) {
    // Check if within snapping bounds of targets
    const snapStart = drawStartPoint;
    const snapEnd = getSnapTarget(drawCurrentPoint.x, drawCurrentPoint.y) || { type: 'free', x: drawCurrentPoint.x, y: drawCurrentPoint.y };
    
    const length = Math.hypot(snapEnd.x - snapStart.x, snapEnd.y - snapStart.y);
    const isValid = (length > 25 && length < 220);

    // 1. Draw Max Length Dashed Guide Circle (Poly Bridge Style)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(snapStart.x, snapStart.y, 220, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. Draw preview wooden line segment
    ctx.strokeStyle = isValid ? 'rgba(40, 40, 50, 0.5)' : 'rgba(220, 50, 50, 0.5)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(snapStart.x, snapStart.y);
    ctx.lineTo(snapEnd.x, snapEnd.y);
    ctx.stroke();

    // Draw preview nodes
    ctx.fillStyle = isValid ? '#f8d030' : '#d93838';
    ctx.strokeStyle = '#281c15';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(snapStart.x, snapStart.y, 5, 0, Math.PI * 2);
    ctx.arc(snapEnd.x, snapEnd.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 3. Draw Poly Bridge Cost/Length/Angle Tooltip
    const midX = (snapStart.x + snapEnd.x) / 2;
    const midY = (snapStart.y + snapEnd.y) / 2;
    const angle = Math.atan2(snapEnd.y - snapStart.y, snapEnd.x - snapStart.x);
    const angleDeg = Math.round(Math.abs(angle * 180 / Math.PI));
    const lengthM = (length / 100).toFixed(2);
    const cost = Math.round(length * 2.5);

    ctx.fillStyle = 'rgba(45, 45, 60, 0.85)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;

    const tooltipText = `$${cost}  ${lengthM}m  ${angleDeg}°`;
    ctx.font = 'bold 12px Outfit, Arial';
    const textWidth = ctx.measureText(tooltipText).width;

    const boxW = textWidth + 16;
    const boxH = 22;
    const boxX = midX - boxW / 2;
    const boxY = midY - 32;

    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(boxX, boxY, boxW, boxH, 4);
    } else {
      ctx.rect(boxX, boxY, boxW, boxH);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tooltipText, midX, boxY + boxH / 2);
  }

  // Level 2: Draw Slingshot Elastic Pull Preview
  if (currentLevel === 2 && isDraggingSlingshot && slingshotDragPoint) {
    // Red target trajectory dotted path
    const originX = 250;
    const originY = 460;
    const forceX = (originX - slingshotDragPoint.x) * 0.15;
    const forceY = (originY - slingshotDragPoint.y) * 0.15;

    // Simple forward trajectory prediction dots (gravity-based)
    ctx.fillStyle = 'rgba(255, 230, 0, 0.4)';
    let tempX = originX;
    let tempY = originY - 15;
    let tempVx = forceX;
    let tempVy = forceY;
    
    for (let i = 0; i < 20; i++) {
      tempX += tempVx;
      tempY += tempVy;
      tempVy += 0.4; // Simulate gravity
      
      ctx.beginPath();
      ctx.arc(tempX, tempY, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ==========================================================================
// 7. Visual Particle Effects
// ==========================================================================

function spawnBreakParticles(x, y, count) {
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x,
      y: y,
      vx: (Math.random() - 0.5) * 8,
      vy: (Math.random() - 0.5) * 8 - 2,
      size: Math.random() * 4 + 2,
      color: '#ff3366',
      alpha: 1,
      decay: Math.random() * 0.02 + 0.02
    });
  }
}

function spawnSuccessParticles(x, y, count) {
  const colors = ['#00f5a0', '#00f2fe', '#ffe600'];
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x,
      y: y,
      vx: (Math.random() - 0.5) * 6,
      vy: (Math.random() - 0.5) * 6 - 3,
      size: Math.random() * 5 + 2,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 1,
      decay: Math.random() * 0.015 + 0.01
    });
  }
}

function updateAndDrawParticles() {
  particles.forEach((p, idx) => {
    p.x += p.vx;
    p.y += p.vy;
    p.alpha -= p.decay;
    
    if (p.alpha <= 0) {
      particles.splice(idx, 1);
      return;
    }
    
    ctx.fillStyle = p.color;
    ctx.globalAlpha = p.alpha;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1.0; // Reset
}

// ==========================================================================
// 8. HUD & Message Banners helpers
// ==========================================================================

function showStatusBanner(title, subtitle) {
  statusBannerTitle.textContent = title;
  statusBannerSubtitle.textContent = subtitle;
  gameStatusBanner.className = 'banner-overlay';
  gameStatusBanner.classList.remove('hidden');
}

function showSuccessBanner(title, subtitle) {
  statusBannerTitle.textContent = title;
  statusBannerSubtitle.textContent = subtitle;
  gameStatusBanner.className = 'banner-overlay success-banner';
  gameStatusBanner.classList.remove('hidden');
}

function hideStatusBanner() {
  gameStatusBanner.classList.add('hidden');
}

function showTemporaryBanner(title, subtitle, duration) {
  showStatusBanner(title, subtitle);
  setTimeout(() => {
    // Ensure we don't hide success banner or victory panels accidentally
    if (!isLevelCompleted) {
      hideStatusBanner();
    }
  }, duration);
}
