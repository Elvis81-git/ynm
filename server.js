const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 3000;

// Serve static files from the public directory
app.use(express.static(path.join(__dirname, 'public')));

// Store active rooms
// Room structure:
// rooms[code] = {
//   code: string,
//   players: { [socketId]: { id: string, role: 'runner' | 'helper' | null } },
//   runnerId: string | null,
//   helperId: string | null
// }
const rooms = {};

// Helper to generate room code
function generateRoomCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
  } while (rooms[code]); // Ensure unique
  return code;
}

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);
  let currentRoomCode = null;

  // 1. Create Room
  socket.on('createRoom', () => {
    const code = generateRoomCode();
    rooms[code] = {
      code: code,
      players: {},
      runnerId: null,
      helperId: null
    };

    // Join room channel
    socket.join(code);
    currentRoomCode = code;

    // Add player
    rooms[code].players[socket.id] = { id: socket.id, role: null };

    socket.emit('roomCreated', { roomCode: code, players: rooms[code].players });
    console.log(`Room created: ${code} by ${socket.id}`);
  });

  // 2. Join Room
  socket.on('joinRoom', (code) => {
    const roomCode = code.trim().toUpperCase();
    const room = rooms[roomCode];

    if (!room) {
      socket.emit('joinError', '房間不存在！');
      return;
    }

    const playerIds = Object.keys(room.players);
    if (playerIds.length >= 2) {
      socket.emit('joinError', '房間已滿！');
      return;
    }

    // Join channel
    socket.join(roomCode);
    currentRoomCode = roomCode;

    // Add player
    room.players[socket.id] = { id: socket.id, role: null };

    // Broadcast update to all in room
    io.to(roomCode).emit('roomJoined', {
      roomCode: roomCode,
      players: room.players
    });

    console.log(`Player ${socket.id} joined room ${roomCode}`);
  });

  // 3. Select Role
  socket.on('selectRole', ({ role }) => {
    if (!currentRoomCode) return;
    const room = rooms[currentRoomCode];
    if (!room) return;

    // Check if role is valid
    if (role !== 'runner' && role !== 'helper') return;

    // Reset previous selection for this socket
    const prevRole = room.players[socket.id].role;
    if (prevRole === 'runner') room.runnerId = null;
    if (prevRole === 'helper') room.helperId = null;

    // Check if role is already taken
    if (role === 'runner' && room.runnerId && room.runnerId !== socket.id) {
      socket.emit('roleSelectError', '「控制者」已被選擇！');
      return;
    }
    if (role === 'helper' && room.helperId && room.helperId !== socket.id) {
      socket.emit('roleSelectError', '「輔助者」已被選擇！');
      return;
    }

    // Assign role
    room.players[socket.id].role = role;
    if (role === 'runner') {
      room.runnerId = socket.id;
    } else {
      room.helperId = socket.id;
    }

    // Broadcast room status to everyone in the room
    io.to(currentRoomCode).emit('roomUpdated', {
      players: room.players,
      runnerId: room.runnerId,
      helperId: room.helperId
    });

    // Check if both players are ready and have distinct roles
    const playerIds = Object.keys(room.players);
    if (playerIds.length === 2 && room.runnerId && room.helperId) {
      // Start game
      io.to(currentRoomCode).emit('gameStart', {
        runnerId: room.runnerId,
        helperId: room.helperId
      });
      console.log(`Game starting in room ${currentRoomCode}`);
    }
  });

  // 4. Relay Gameplay Events
  // This relays gameplay messages directly to the other player in the room
  socket.on('gameEvent', (data) => {
    if (!currentRoomCode) return;
    socket.to(currentRoomCode).emit('gameEvent', data);
  });

  // 5. Disconnect
  socket.on('disconnect', () => {
    console.log(`User disconnected: ${socket.id}`);
    if (currentRoomCode) {
      const room = rooms[currentRoomCode];
      if (room) {
        // Clean up role tracking
        if (room.runnerId === socket.id) room.runnerId = null;
        if (room.helperId === socket.id) room.helperId = null;

        // Remove player
        delete room.players[socket.id];

        const remainingPlayers = Object.keys(room.players);
        if (remainingPlayers.length === 0) {
          // No players left, delete room
          delete rooms[currentRoomCode];
          console.log(`Room ${currentRoomCode} deleted`);
        } else {
          // Notify remaining player
          io.to(currentRoomCode).emit('playerDisconnected', {
            socketId: socket.id,
            players: room.players,
            runnerId: room.runnerId,
            helperId: room.helperId
          });
          console.log(`Player ${socket.id} left room ${currentRoomCode}. Notified remaining players.`);
        }
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
