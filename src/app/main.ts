import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import 'flag-icons/css/flag-icons.min.css'
import './scale.css'
import './theme.css'

createApp(App).use(createPinia()).mount('#app')
