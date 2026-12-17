import { health } from '#/routes/health.js'
import { example } from '#/routes/example.js'
import { migration } from '#/routes/migration_route.js'
import { uploadRoute } from '#/routes/upload.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([health, ...example, ...uploadRoute, ...migration])
    }
  }
}
