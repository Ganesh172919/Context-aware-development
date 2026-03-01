import express from 'express';

const app = express();
app.use(express.json());

// Basic API Key Middleware
app.use((req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey || apiKey !== 'super-secret-key') {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', component: 'api-gateway' });
});

// Route requests to appropriate internal services
app.use('/api/v1/context', (req, res) => {
  // Mock routing to Context Provider
  res.json({ message: 'Routed to ContextOS Core Engine' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`API Gateway running on port ${PORT}`);
});
