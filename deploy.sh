#!/bin/bash
# TachiReel VPS Deployment Script
# Run on your VPS to set up the production environment

set -e

echo "🚀 TachiReel Production Deployment"
echo "=================================="

# Check if running as root
if [ "$EUID" -eq 0 ]; then
  echo "❌ Please don't run as root. Run as a user with sudo privileges."
  exit 1
fi

# Configuration
APP_DIR="/opt/tachireel"
REPO_URL="https://github.com/Trishit6/TachiReel.git"
BRANCH="main"

# Create app directory
sudo mkdir -p $APP_DIR
sudo chown $USER:$USER $APP_DIR
cd $APP_DIR

# Clone or pull repository
if [ -d ".git" ]; then
  echo "📥 Pulling latest changes..."
  git fetch origin
  git reset --hard origin/$BRANCH
else
  echo "📥 Cloning repository..."
  git clone -b $BRANCH $REPO_URL .
fi

# Create production environment file if not exists
if [ ! -f ".env.production" ]; then
  echo "📝 Creating .env.production from template..."
  cp .env.production.example .env.production
  echo "⚠️  Please edit .env.production with your production values!"
  echo "   Required: CLERK keys, RESEND_API_KEY, DB_PASSWORD, etc."
  exit 1
fi

# Create necessary directories
mkdir -p certbot/conf certbot/www nginx/conf.d init-db backend/uploads

# Generate SSL certificates if not exist
if [ ! -f "certbot/conf/live/tachireel.vercel.app/fullchain.pem" ]; then
  echo "🔐 Generating initial SSL certificates..."
  docker run --rm \
    -v "$(pwd)/certbot/conf:/etc/letsencrypt" \
    -v "$(pwd)/certbot/www:/var/www/certbot" \
    certbot/certbot certonly --webroot \
    -w /var/www/certbot \
    -d tachireel.vercel.app \
    -d api.tachireel.app \
    --email admin@yourdomain.com \
    --agree-tos --no-eff-email \
    --non-interactive
fi

# Build and start services
echo "🐳 Building and starting containers..."
docker compose -f docker-compose.yml --env-file .env.production up -d --build

# Wait for database to be ready
echo "⏳ Waiting for database..."
sleep 10

# Run database migrations
echo "🗄️ Running database migrations..."
docker compose exec -T backend pnpm --filter=backend db:migrate

# Show status
echo ""
echo "✅ Deployment complete!"
echo ""
echo "📊 Service Status:"
docker compose ps

echo ""
echo "📝 Next steps:"
echo "1. Verify .env.production has all required values"
echo "2. Check logs: docker compose logs -f backend"
echo "3. Test API: curl https://api.tachireel.app/api/v1/health"
echo "4. Set up monitoring/alerts"
echo ""
echo "🔗 URLs:"
echo "   API: https://api.tachireel.app"
echo "   Media: https://api.tachireel.app/media/"